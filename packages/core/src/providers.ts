import { PERSISTENT_FORMATS, type AdFormat, type AdRequest, type AdResult, type Clock, type MonetizationProvider, type ProviderConfig } from '@brilliance/monetization-config-schema';
import type { ProviderState } from '@brilliance/monetization-policy-engine';
import type { ProviderDiagnostics, ProviderStatus, Timeouts } from './types.js';
import { TimeoutError, errMsg, withTimeout } from './util.js';

export interface ProviderSlot {
  readonly provider: MonetizationProvider;
  status: ProviderStatus;
  consecutiveFailures: number;
  suspendedUntil: number;
  lastError: string | null;
  init?: Promise<boolean>;
}

export interface ProviderRegistryOptions {
  providers: MonetizationProvider[];
  clock: Clock;
  timeouts: Pick<Timeouts, 'providerCallMs'>;
  /** Built lazily, at the moment a provider is initialised. */
  config: () => ProviderConfig;
  circuitBreakerThreshold?: number;
  circuitBreakerCooldownMs?: number;
  onEvent: (type: 'provider_error' | 'provider_suspended', providerId: string, detail?: string) => void;
}

/**
 * Owns provider lifecycle: lazy initialisation, readiness, the circuit breaker
 * and teardown. It never decides whether an ad may be shown.
 */
export class ProviderRegistry {
  readonly slots: ProviderSlot[];

  constructor(private readonly o: ProviderRegistryOptions) {
    this.slots = o.providers.map((provider) => ({ provider, status: 'not_initialized', consecutiveFailures: 0, suspendedUntil: 0, lastError: null }));
  }

  get size(): number {
    return this.slots.length;
  }

  /** Mark providers that were not started as deferred (initialised on first allowed use). */
  defer(): void {
    for (const s of this.slots) if (s.status === 'not_initialized') s.status = 'deferred';
  }

  initAll(): Promise<boolean[]> {
    return Promise.all(this.slots.map((s) => this.init(s)));
  }

  init(slot: ProviderSlot): Promise<boolean> {
    if (slot.status === 'ready') return Promise.resolve(true);
    if (slot.init) return slot.init;
    slot.status = 'initializing';
    slot.init = withTimeout(slot.provider.initialize(this.o.config()), this.o.timeouts.providerCallMs, `${slot.provider.id}.initialize`)
      .then(() => { slot.status = 'ready'; return true; })
      .catch((e: unknown) => {
        slot.status = 'failed';
        slot.lastError = errMsg(e);
        slot.init = undefined;
        this.o.onEvent('provider_error', slot.provider.id, 'initialize_failed');
        return false;
      });
    return slot.init;
  }

  /**
   * First non-failed provider supporting the format, else any provider supporting it.
   * Persistent formats (banner) count as supported only if the provider can `hide()` them.
   */
  slotFor(format: AdFormat): ProviderSlot | undefined {
    const can = (s: ProviderSlot) => s.provider.supports(format) && (!PERSISTENT_FORMATS.has(format) || typeof s.provider.hide === 'function');
    return this.slots.find((s) => s.status !== 'failed' && can(s)) ?? this.slots.find(can);
  }

  /** Remove a persistent ad. Never rejects; a failure counts toward the circuit breaker. */
  async hide(slot: ProviderSlot, format: AdFormat): Promise<void> {
    try {
      await withTimeout(Promise.resolve(slot.provider.hide?.(format)), this.o.timeouts.providerCallMs, 'hide');
    } catch (e) {
      this.recordFailure(slot, e);
    }
  }

  isSuspended(slot: ProviderSlot): boolean {
    return slot.suspendedUntil > this.o.clock.now();
  }

  /** Provider state without I/O, for synchronous checks (readiness unknown). */
  stateSync(format: AdFormat): ProviderState {
    const slot = this.slotFor(format);
    return slot
      ? { available: slot.status === 'ready' || slot.status === 'deferred', suspended: this.isSuspended(slot), supports: true, ready: null }
      : { available: this.slots.length > 0, suspended: false, supports: false, ready: null };
  }

  /** Full provider state (policy step 7). Initialises the provider if needed. */
  async state(format: AdFormat, slot: ProviderSlot | undefined): Promise<ProviderState> {
    if (!slot) return { available: this.slots.length > 0, suspended: false, supports: false, ready: null };
    if (slot.status !== 'ready') await this.init(slot);
    if (slot.status !== 'ready') return { available: false, suspended: false, supports: true, ready: null };
    if (this.isSuspended(slot)) return { available: true, suspended: true, supports: true, ready: null };
    let ready = false;
    try {
      ready = await withTimeout(slot.provider.isReady(format), this.o.timeouts.providerCallMs, 'isReady');
    } catch (e) {
      this.recordFailure(slot, e);
    }
    return { available: true, suspended: false, supports: true, ready };
  }

  recordFailure(slot: ProviderSlot, e: unknown): void {
    slot.consecutiveFailures += 1;
    slot.lastError = errMsg(e);
    this.o.onEvent('provider_error', slot.provider.id, e instanceof TimeoutError ? 'timeout' : 'error');
    if (slot.consecutiveFailures >= (this.o.circuitBreakerThreshold ?? 3)) {
      slot.suspendedUntil = this.o.clock.now() + (this.o.circuitBreakerCooldownMs ?? 10 * 60_000);
      slot.consecutiveFailures = 0;
      this.o.onEvent('provider_suspended', slot.provider.id);
    }
  }

  /**
   * Show through a provider. Never rejects: a throw, a hang (timeout) or a malformed
   * result becomes a `failed` result and counts toward the circuit breaker.
   */
  async show(slot: ProviderSlot, request: AdRequest, timeoutMs: number): Promise<AdResult> {
    try {
      const result = await withTimeout(slot.provider.show(request), timeoutMs, 'show');
      if (!result || typeof result.status !== 'string') throw new Error('provider returned an invalid result');
      if (result.status === 'failed') this.recordFailure(slot, new Error(result.reason ?? 'failed'));
      else if (result.status !== 'unsupported') slot.consecutiveFailures = 0;
      return result;
    } catch (e) {
      this.recordFailure(slot, e);
      return { requestId: request.requestId, status: 'failed', impressionRecorded: false, reason: errMsg(e) };
    }
  }

  async destroyAll(): Promise<void> {
    await Promise.all(this.slots.map((s) => withTimeout(s.provider.destroy(), this.o.timeouts.providerCallMs, 'destroy').catch(() => undefined)));
  }

  statuses(): { id: string; status: ProviderStatus }[] {
    return this.slots.map((s) => ({ id: s.provider.id, status: s.status }));
  }

  diagnostics(): ProviderDiagnostics[] {
    return this.slots.map((s) => ({
      id: s.provider.id,
      status: s.status,
      consecutiveFailures: s.consecutiveFailures,
      suspendedUntil: this.isSuspended(s) ? s.suspendedUntil : null,
      lastError: s.lastError,
    }));
  }
}

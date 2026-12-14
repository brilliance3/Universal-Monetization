import {
  resolveConfig,
  type MonetizationConfig,
  type MonetizationConfigInput,
  type PresetId,
  type RemoteConfigSource,
  type RemoteStatus,
  type RemoteValues,
} from '@brilliance/monetization-config-schema';
import type { PersistedState } from './persisted.js';
import type { PolicySnapshot } from './types.js';
import { withTimeout } from './util.js';

export interface ConfigStateOptions {
  preset?: PresetId;
  config?: MonetizationConfigInput;
  lockedPolicy?: MonetizationConfigInput;
  killSwitch?: boolean;
  remoteConfig?: RemoteConfigSource;
  remoteConfigMs: number;
  persisted: PersistedState;
}

/**
 * Holds the effective policy (spec §11.2): preset → app config → validated remote values
 * → locked app policy → kill switch, with the safety floor enforced by `resolveConfig`.
 * Remote values are cached only when they pass validation.
 */
export class ConfigState {
  resolved: ReturnType<typeof resolveConfig>;
  private remoteValues: RemoteValues | undefined;

  constructor(private readonly o: ConfigStateOptions) {
    this.resolved = resolveConfig(this.input());
  }

  get config(): MonetizationConfig {
    return this.resolved.config;
  }

  private input() {
    return {
      ...(this.o.preset ? { preset: this.o.preset } : {}),
      ...(this.o.config ? { config: this.o.config } : {}),
      ...(this.o.lockedPolicy ? { locked: this.o.lockedPolicy } : {}),
      ...(this.remoteValues ? { remote: this.remoteValues } : {}),
      killSwitch: this.o.killSwitch === true,
    };
  }

  resolve(): void {
    this.resolved = resolveConfig(this.input());
  }

  async loadCached(): Promise<void> {
    const remote = await this.o.persisted.loadRemote();
    if (remote) this.remoteValues = remote;
  }

  /** Fetch and apply remote values. Keeps the last good cached values on any failure. Never rejects. */
  async refresh(online: boolean): Promise<RemoteStatus> {
    const src = this.o.remoteConfig;
    if (src && online) {
      try {
        const values = await withTimeout(src.fetch(), this.o.remoteConfigMs, 'remoteConfig.fetch');
        if (values && typeof values === 'object') {
          this.remoteValues = values;
          this.resolve();
          if (this.resolved.remoteStatus === 'applied') this.o.persisted.saveRemote(values);
          return this.resolved.remoteStatus;
        }
      } catch { /* keep cached values */ }
    }
    this.resolve();
    return this.resolved.remoteStatus;
  }

  isAdsActive(runtimeEnabled: boolean): boolean {
    const c = this.resolved.config;
    return c.enabled && runtimeEnabled && !this.resolved.killSwitch && c.mode !== 'disabled' && Object.values(c.formats).some(Boolean);
  }

  snapshot(runtimeEnabled: boolean): PolicySnapshot {
    const r = this.resolved;
    return {
      config: JSON.parse(JSON.stringify(r.config)) as MonetizationConfig,
      killSwitch: r.killSwitch,
      runtimeEnabled,
      remoteStatus: r.remoteStatus,
      remoteAppliedKeys: [...r.remoteAppliedKeys],
      costRecovery: { ...r.costRecovery },
      failSafeReason: r.failSafeReason,
      errors: [...r.errors],
      warnings: [...r.warnings],
    };
  }
}

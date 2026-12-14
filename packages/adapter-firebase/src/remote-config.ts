import { REMOTE_KEYS, type RemoteConfigSource, type RemoteValues } from '@brilliance/monetization-config-schema';

export type RemoteValueSource = 'remote' | 'default' | 'static';

export interface RemoteValueEntry {
  value: string;
  /** Where Firebase took the value from. `undefined` when the platform does not say. */
  source: RemoteValueSource | undefined;
}

/** What the source needs from Firebase Remote Config, whatever SDK provides it. */
export interface RemoteConfigReader {
  fetchAndActivate(): Promise<unknown>;
  getAll(): Promise<Record<string, RemoteValueEntry>>;
}

export interface RemoteConfigSourceOptions {
  /**
   * Also pass values that come from in-app defaults or static defaults. Default false:
   * the app's own `monetization.config.json` already covers the local baseline, and an
   * in-app default must not look like an operator's remote decision.
   */
  includeDefaults?: boolean;
}

const KEYS: ReadonlySet<string> = new Set(REMOTE_KEYS);

/**
 * Remote policy from Firebase Remote Config. Only this SDK's keys (spec §11.1) are read;
 * values are validated by the core, and the safety floor cannot be relaxed by any of them.
 * A fetch failure rejects, so the core keeps its last good cached values.
 */
export function createRemoteConfigSource(reader: RemoteConfigReader, options: RemoteConfigSourceOptions = {}): RemoteConfigSource {
  return {
    id: 'firebase-remote-config',
    async fetch(): Promise<RemoteValues> {
      await reader.fetchAndActivate();
      const all = await reader.getAll();
      const out: RemoteValues = {};
      for (const [key, entry] of Object.entries(all)) {
        if (!KEYS.has(key) || typeof entry?.value !== 'string') continue;
        if (!options.includeDefaults && (entry.source === 'default' || entry.source === 'static')) continue;
        out[key] = entry.value;
      }
      return out;
    },
  };
}

// ---- Adapters for the two common SDKs (both injected: no runtime dependency) ----

interface WebValue { asString(): string; getSource(): RemoteValueSource }

/**
 * Firebase JS SDK (modular):
 * `fromFirebaseWeb(getRemoteConfig(app), { fetchAndActivate, getAll })`.
 */
export function fromFirebaseWeb<RC>(remoteConfig: RC, fns: { fetchAndActivate(rc: RC): Promise<boolean>; getAll(rc: RC): Record<string, WebValue> }): RemoteConfigReader {
  return {
    fetchAndActivate: () => fns.fetchAndActivate(remoteConfig),
    async getAll() {
      const out: Record<string, RemoteValueEntry> = {};
      for (const [k, v] of Object.entries(fns.getAll(remoteConfig))) out[k] = { value: v.asString(), source: v.getSource() };
      return out;
    },
  };
}

/** `GetValueSource` of `@capacitor-firebase/remote-config`: 0 static · 1 default · 2 remote. */
const CAPACITOR_SOURCE: Record<number, RemoteValueSource> = { 0: 'static', 1: 'default', 2: 'remote' };

/** `FirebaseRemoteConfig` from `@capacitor-firebase/remote-config` (v8.3+ for `getAll`). */
export function fromCapacitorFirebase(plugin: {
  fetchAndActivate(): Promise<void>;
  getAll(): Promise<{ values: Record<string, { value: string; source?: number }> }>;
}): RemoteConfigReader {
  return {
    fetchAndActivate: () => plugin.fetchAndActivate(),
    async getAll() {
      const { values } = await plugin.getAll();
      const out: Record<string, RemoteValueEntry> = {};
      for (const [k, v] of Object.entries(values ?? {})) out[k] = { value: v.value, source: v.source === undefined ? undefined : CAPACITOR_SOURCE[v.source] };
      return out;
    },
  };
}

import { describe, expect, it } from 'vitest';
import { fetchAndActivate, getAll, type RemoteConfig } from 'firebase/remote-config';
import { logEvent, type Analytics } from 'firebase/analytics';
import { GetValueSource, type FirebaseRemoteConfigPlugin } from '@capacitor-firebase/remote-config';
import type { FirebaseAnalyticsPlugin } from '@capacitor-firebase/analytics';
import { createAnalyticsForwarder, createRemoteConfigSource, fromCapacitorFirebase, fromCapacitorFirebaseAnalytics, fromFirebaseWeb, fromFirebaseWebAnalytics } from '@brilliance/monetization-adapter-firebase';

// Compile-time contracts: the real SDK functions and plugin objects fit the adapters.
// Nothing is called at runtime — no Firebase app is created and no network is used.
const web = (rc: RemoteConfig) => fromFirebaseWeb(rc, { fetchAndActivate, getAll });
const cap = (p: FirebaseRemoteConfigPlugin) => fromCapacitorFirebase(p);
const webGa = (a: Analytics) => fromFirebaseWebAnalytics(a, logEvent);
const capGa = (p: FirebaseAnalyticsPlugin) => fromCapacitorFirebaseAnalytics(p);

describe('contract: Firebase SDKs', () => {
  it('real SDK signatures are accepted by the adapters', () => {
    for (const f of [web, cap, webGa, capGa, createRemoteConfigSource, createAnalyticsForwarder]) expect(typeof f).toBe('function');
  });

  it('the Capacitor plugin\'s value-source enum matches the mapping used by the adapter', () => {
    expect([GetValueSource.Static, GetValueSource.Default, GetValueSource.Remote]).toEqual([0, 1, 2]);
  });
});

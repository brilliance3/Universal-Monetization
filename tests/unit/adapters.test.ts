import { describe, expect, it } from 'vitest';
import { createKeyValueStorage, createMemoryStorage, createWebStorage } from '@brilliance/monetization-adapter-storage';
import { createManualClock, createMockProvider } from '@brilliance/monetization-adapter-mock';

describe('storage adapters', () => {
  it('memory storage', async () => {
    const s = createMemoryStorage({ a: '1' });
    expect(await s.get('a')).toBe('1');
    await s.set('b', '2'); await s.remove('a');
    expect(await s.get('a')).toBeNull();
    expect(s.dump()).toEqual({ b: '2' });
  });

  it('web storage with prefix, and memory fallback when the backend throws', async () => {
    const map = new Map<string, string>();
    const ls = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
    const s = createWebStorage(ls, 'p:');
    await s.set('x', 'y');
    expect(map.get('p:x')).toBe('y');
    expect(await s.get('x')).toBe('y');
    await s.remove('x');
    expect(await s.get('x')).toBeNull();
    const bad = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('quota'); }, removeItem: () => { throw new Error('denied'); } };
    const f = createWebStorage(bad);
    await f.set('k', 'v');
    expect(await f.get('k')).toBe('v');
    await f.remove('k');
    expect(await f.get('k')).toBeNull();
  });

  it('falls back to memory without localStorage, and probes it when present', async () => {
    const s = createWebStorage(null);
    await s.set('a', 'b');
    expect(await s.get('a')).toBe('b');
    expect(await createWebStorage().get('nothing')).toBeNull(); // Node: no localStorage
    const map = new Map<string, string>();
    (globalThis as Record<string, unknown>).localStorage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
    try {
      const g = createWebStorage();
      await g.set('z', '1');
      expect(map.get('z')).toBe('1');
      (globalThis as Record<string, unknown>).localStorage = { setItem: () => { throw new Error('private mode'); } };
      const h = createWebStorage();
      await h.set('q', '1');
      expect(await h.get('q')).toBe('1');
    } finally {
      delete (globalThis as Record<string, unknown>).localStorage;
    }
  });

  it('key-value wrapper swallows backend errors', async () => {
    const map = new Map<string, string>();
    const kv = createKeyValueStorage({ get: async (k) => map.get(k), set: async (k, v) => void map.set(k, v), remove: async (k) => void map.delete(k) }, 'um/');
    await kv.set('a', '1');
    expect(map.get('um/a')).toBe('1');
    expect(await kv.get('missing')).toBeNull();
    await kv.remove('a');
    const broken = createKeyValueStorage({ get: async () => { throw new Error(); }, set: async () => { throw new Error(); }, remove: async () => { throw new Error(); } });
    expect(await broken.get('a')).toBeNull();
    await expect(broken.set('a', '1')).resolves.toBeUndefined();
    await expect(broken.remove('a')).resolves.toBeUndefined();
  });
});

describe('mock provider', () => {
  const req = (format: 'rewarded' | 'interstitial' | 'banner', id = 'r1') => ({ placementId: 'p', format, requestId: id });

  it('records calls and returns scripted outcomes', async () => {
    const m = createMockProvider({ formats: ['rewarded', 'interstitial'], revenueMicros: { rewarded: 1500 } });
    await m.initialize({ appId: 'a', testMode: true, adUnits: {} });
    expect(m.initialized).toBe(true);
    expect(m.config?.testMode).toBe(true);
    expect(m.supports('banner')).toBe(false);
    expect(await m.isReady('rewarded')).toBe(true);
    m.enqueue('rewarded', 'dismissed', 'no_fill', 'failed');
    expect(await m.show(req('rewarded'))).toMatchObject({ status: 'dismissed', impressionRecorded: true, rewardEarned: false });
    expect(await m.show(req('rewarded'))).toMatchObject({ status: 'no_fill', impressionRecorded: false });
    expect(await m.show(req('rewarded'))).toMatchObject({ status: 'failed' });
    const done = await m.show(req('rewarded'));
    expect(done).toMatchObject({ status: 'completed', rewardEarned: true, revenue: { valueMicros: 1500 } });
    expect(await m.show(req('interstitial'))).toMatchObject({ status: 'completed', rewardEarned: false });
    expect(await m.show(req('banner'))).toMatchObject({ status: 'unsupported' });
    m.enqueue('interstitial', 'throw');
    await expect(m.show(req('interstitial'))).rejects.toThrow(/crashed/);
    expect(m.inFlight).toBe(0);
    m.setReady('rewarded', false);
    expect(await m.isReady('rewarded')).toBe(false);
    await m.preload(req('rewarded'));
    expect(await m.isReady('rewarded')).toBe(true);
    m.setDefaultOutcome('no_fill');
    expect((await m.show(req('rewarded'))).status).toBe('no_fill');
    await m.destroy();
    expect(m.initialized).toBe(false);
    expect(m.calls.map((c) => c.method)).toContain('destroy');
  });

  it('can fail init, hang, add latency and use a presenter', async () => {
    await expect(createMockProvider({ failInitialize: true }).initialize({ appId: 'a', testMode: true, adUnits: {} })).rejects.toThrow();
    const hang = createMockProvider({ defaultOutcome: 'hang' });
    const p = hang.show(req('rewarded'));
    const raced = await Promise.race([p, new Promise((r) => setTimeout(() => r('timeout'), 20))]);
    expect(raced).toBe('timeout');
    const slow = createMockProvider({ latencyMs: 5, presenter: async () => 'dismissed' });
    expect((await slow.show(req('interstitial'))).status).toBe('dismissed');
    expect(await createMockProvider({ ready: { rewarded: false } }).isReady('rewarded')).toBe(false);
  });

  it('manual clock', () => {
    const c = createManualClock(1000);
    c.advance(5);
    expect(c.now()).toBe(1005);
    c.set(1);
    expect(c.now()).toBe(1);
  });
});

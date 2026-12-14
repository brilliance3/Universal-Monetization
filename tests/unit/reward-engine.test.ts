import { describe, expect, it } from 'vitest';
import { RewardLedger, RewardPolicyError, defaultIdGenerator } from '@brilliance/monetization-reward-engine';
import { createMemoryStorage } from '@brilliance/monetization-adapter-storage';
import { createManualClock } from '@brilliance/monetization-adapter-mock';

const hint = { type: 'hint', amount: 1 };

async function ledger(storage = createMemoryStorage(), retain?: number) {
  let n = 0;
  const l = new RewardLedger({ storage, storageKey: 'r', clock: createManualClock(), idGenerator: () => `tx${++n}`, ...(retain ? { retain } : {}) });
  await l.load();
  return l;
}

describe('RewardLedger', () => {
  it('grants exactly once per transaction, whatever the number of callbacks', async () => {
    const l = await ledger();
    const tx = l.begin(hint, 'home');
    const outcomes = await Promise.all([l.complete(tx.id, true), l.complete(tx.id, true), l.complete(tx.id, true)]);
    expect(outcomes.filter((o) => o === 'granted')).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'duplicate')).toHaveLength(2);
    expect(l.get(tx.id)!.status).toBe('granted');
  });

  it('does not grant when the ad was not completed', async () => {
    const l = await ledger();
    const tx = l.begin(hint, 'home');
    expect(await l.complete(tx.id, false)).toBe('not_earned');
    expect(await l.complete(tx.id, true)).toBe('duplicate');
  });

  it('never grants twice across an app restart', async () => {
    const storage = createMemoryStorage();
    const a = await ledger(storage);
    const tx = a.begin(hint, 'home');
    expect(await a.complete(tx.id, true)).toBe('granted');
    const b = await ledger(storage);
    expect(await b.complete(tx.id, true)).toBe('duplicate');
  });

  it('abandons transactions left pending by a crash', async () => {
    const storage = createMemoryStorage();
    const a = await ledger(storage);
    const tx = a.begin(hint, 'home');
    await a.complete(a.begin(hint, 'x').id, false); // forces a persist that includes the pending tx
    const b = await ledger(storage);
    expect(b.get(tx.id)!.status).toBe('abandoned');
    expect(await b.complete(tx.id, true)).toBe('duplicate');
  });

  it('holds server-verified rewards until a verdict arrives (SSV)', async () => {
    const l = await ledger();
    const tx = l.begin({ type: 'ai_credit', amount: 3, requiresServerVerification: true }, 'home');
    expect(await l.complete(tx.id, true)).toBe('pending_verification');
    expect(await l.complete(tx.id, true)).toBe('pending_verification');
    expect(l.list('pending_verification')).toHaveLength(1);
    expect(await l.confirmVerified(tx.id, true)).toBe('granted');
    expect(await l.confirmVerified(tx.id, true)).toBe('duplicate');
    const tx2 = l.begin({ type: 'ai_credit', amount: 3, requiresServerVerification: true }, 'home');
    await l.complete(tx2.id, true);
    expect(await l.confirmVerified(tx2.id, false)).toBe('not_earned');
    expect(l.get(tx2.id)!.status).toBe('rejected');
    expect(await l.confirmVerified('nope', true)).toBe('unknown_transaction');
    const tx3 = l.begin(hint, 'home');
    expect(await l.confirmVerified(tx3.id, true)).toBe('duplicate'); // not awaiting verification
  });

  it('refuses rewards that affect competitive outcomes or are malformed', async () => {
    const l = await ledger();
    expect(() => l.begin({ type: 'attack_boost', amount: 1, affectsCompetitiveOutcome: true }, 'home')).toThrow(RewardPolicyError);
    expect(() => l.begin({ type: 'x', amount: 0 }, 'home')).toThrow(/positive/);
    expect(() => l.begin({ type: 'x', amount: Infinity }, 'home')).toThrow(/positive/);
    expect(() => l.begin({ type: '', amount: 1 }, 'home')).toThrow(/type/);
  });

  it('handles unknown ids, abandon and listing', async () => {
    const l = await ledger();
    expect(await l.complete('missing', true)).toBe('unknown_transaction');
    const tx = l.begin(hint, 'home');
    await l.abandon(tx.id);
    await l.abandon(tx.id);
    await l.abandon('missing');
    expect(l.get(tx.id)!.status).toBe('abandoned');
    expect(l.get('missing')).toBeUndefined();
    expect(l.list()).toHaveLength(1);
  });

  it('retains a bounded number of settled transactions', async () => {
    const storage = createMemoryStorage();
    const l = await ledger(storage, 3);
    for (let i = 0; i < 6; i++) await l.complete(l.begin(hint, 'h').id, true);
    expect(l.list()).toHaveLength(3);
    expect(JSON.parse(storage.dump()['r']!).txs).toHaveLength(3);
  });

  it('ignores corrupt or foreign ledger data', async () => {
    for (const raw of ['nope', JSON.stringify({ v: 2, txs: [] }), JSON.stringify({ v: 1, txs: [{ bad: true }, null] })]) {
      const l = await ledger(createMemoryStorage({ r: raw }));
      expect(l.list()).toEqual([]);
    }
  });

  it('transactions created before load() are kept and merged (regression)', async () => {
    const storage = createMemoryStorage();
    const a = await ledger(storage);
    const old = a.begin(hint, 'home');
    await a.complete(old.id, true);
    let n = 100;
    const b = new RewardLedger({ storage, storageKey: 'r', clock: createManualClock(), idGenerator: () => `tx${++n}` });
    const early = b.begin(hint, 'home');
    expect(await b.complete(early.id, true)).toBe('granted');
    expect(JSON.parse(storage.dump()['r']!).txs).toHaveLength(1); // nothing written before load
    await b.load();
    expect(b.get(old.id)!.status).toBe('granted');
    expect(b.get(early.id)!.status).toBe('granted');
    expect(JSON.parse(storage.dump()['r']!).txs).toHaveLength(2);
    expect(await b.complete(old.id, true)).toBe('duplicate');
  });

  it('survives storage failures', async () => {
    const broken = { get: async () => null, set: async () => { throw new Error('quota'); }, remove: async () => undefined };
    const l = new RewardLedger({ storage: broken, storageKey: 'r' });
    const tx = l.begin(hint, 'home');
    expect(await l.complete(tx.id, true)).toBe('granted');
  });

  it('generates unique ids with and without crypto.randomUUID', () => {
    const ids = new Set(Array.from({ length: 100 }, () => defaultIdGenerator()));
    expect(ids.size).toBe(100);
    const saved = globalThis.crypto;
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
    try {
      const fallback = Array.from({ length: 100 }, () => defaultIdGenerator());
      for (const id of fallback) expect(id).toMatch(/^tx-[0-9a-z]+-[0-9a-z]+$/);
      expect(new Set(fallback).size).toBe(100);
    } finally {
      Object.defineProperty(globalThis, 'crypto', { value: saved, configurable: true });
    }
  });
});

describe('verification references (SSV)', () => {
  it('records the reference once, on completion, and finds the transaction by it', async () => {
    const { createMemoryStorage } = await import('@brilliance/monetization-adapter-storage');
    const { RewardLedger } = await import('@brilliance/monetization-reward-engine');
    const ledger = new RewardLedger({ storage: createMemoryStorage(), storageKey: 'k' });
    await ledger.load();
    const tx = ledger.begin({ type: 'credit', amount: 1, requiresServerVerification: true }, 'p');
    expect(await ledger.complete(tx.id, true, 'ref-a')).toBe('pending_verification');
    expect(await ledger.complete(tx.id, true, 'ref-b')).toBe('pending_verification');
    expect(ledger.findByVerificationRef('ref-a')?.id).toBe(tx.id);
    expect(ledger.findByVerificationRef('ref-b')).toBeUndefined();
  });
});

describe('RewardLedger — stored ledger from another SDK version (Phase 5)', () => {
  it('reads a newer ledger version and preserves its extra fields', async () => {
    const storage = createMemoryStorage();
    const tx = { id: 'old1', status: 'pending_verification', reward: { type: 'credit', amount: 1, requiresServerVerification: true }, placement: 'p', context: 'home', createdAt: 1, extra: 'kept' };
    await storage.set('r', JSON.stringify({ v: 3, txs: [tx], index: { by: 'id' } }));
    const l = await ledger(storage);
    expect(l.get('old1')?.status).toBe('pending_verification');
    l.begin({ type: 'hint', amount: 1 }, 'home');
    await new Promise((r) => setTimeout(r, 0));
    const written = JSON.parse((await storage.get('r'))!);
    expect(written).toMatchObject({ v: 3, index: { by: 'id' } });
    expect(written.txs.find((t: { id: string }) => t.id === 'old1')).toMatchObject({ extra: 'kept' });
  });

  it('ignores unreadable versions', async () => {
    const storage = createMemoryStorage();
    await storage.set('r', JSON.stringify({ v: 0, txs: [{ id: 'z', status: 'completed' }] }));
    expect((await ledger(storage)).get('z')).toBeUndefined();
  });
});

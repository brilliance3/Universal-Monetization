/**
 * The server-side pattern from docs/integration-guide.md §5b: the same pure usage-engine functions,
 * with state kept per user on the server. A client that skips its own meter still hits the limit.
 */
import { describe, expect, it } from 'vitest';
import {
  consumeAiUsage,
  emptyAiUsageState,
  evaluateAiUsage,
  getPreset,
  grantAiUnits,
  resolveAiTier,
  type AiUsageConfig,
  type AiUsageState,
} from '@brilliance/monetization';

const ai = getPreset('ai-service').ai as AiUsageConfig;
const DAY_OFFSET = 540; // the same fixed value on the client and the server

// --- the guide's server code, with a Map standing in for the database ---
const db = new Map<string, AiUsageState>();
function handleAiRequest(userId: string, products: string[], units: number, now: number) {
  const t = { now, dayOffsetMinutes: DAY_OFFSET };
  const state = db.get(userId) ?? emptyAiUsageState(t);
  const decision = evaluateAiUsage({ ai, state, products, units, ...t });
  if (!decision.allowed) return { status: 429, code: decision.code };
  // …call the AI provider here; record usage only after it succeeded
  db.set(userId, consumeAiUsage(state, resolveAiTier(ai, products), units, t));
  return { status: 200, code: decision.code };
}
function onVerifiedReward(userId: string, transactionId: string, now: number) {
  const t = { now, dayOffsetMinutes: DAY_OFFSET };
  const { state, outcome } = grantAiUnits(db.get(userId) ?? emptyAiUsageState(t), ai, { kind: 'rewarded_top_up', ref: transactionId }, t);
  db.set(userId, state);
  return outcome;
}
// ---

describe('server-side AI quota (integration guide §5b)', () => {
  it('enforces the free quota whatever the client does, and grants verified top-ups once', () => {
    const now = Date.UTC(2026, 11, 16, 3);
    const userId = 'u1';
    db.set(userId, { ...emptyAiUsageState({ now, dayOffsetMinutes: DAY_OFFSET }), dataSharingConsent: true });
    for (let i = 0; i < 20; i++) expect(handleAiRequest(userId, [], 1, now + i).status, `request ${i}`).toBe(200);
    expect(handleAiRequest(userId, [], 1, now + 21)).toEqual({ status: 429, code: 'DAILY_QUOTA_REACHED' });

    expect(onVerifiedReward(userId, 'tx-1', now + 22)).toBe('granted');
    expect(onVerifiedReward(userId, 'tx-1', now + 23)).toBe('duplicate');
    for (let i = 0; i < 3; i++) expect(handleAiRequest(userId, [], 1, now + 30 + i).status).toBe(200);
    expect(handleAiRequest(userId, [], 1, now + 40).status).toBe(429);

    // A paid tier gets its own quota; the next day the free quota is back.
    expect(handleAiRequest(userId, ['ai_plus'], 1, now + 50).status).toBe(200);
    expect(handleAiRequest(userId, [], 1, now + 86_400_000).status).toBe(200);
  });

  it('refuses until the user agreed to share data with the AI provider', () => {
    expect(handleAiRequest('u2', [], 1, Date.UTC(2026, 11, 16))).toEqual({ status: 429, code: 'AI_CONSENT_REQUIRED' });
  });
});

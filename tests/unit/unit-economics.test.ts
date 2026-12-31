import { describe, expect, it } from 'vitest';
import {
  APPPILOT_METRIC_KEYS,
  aiCostFromCostOptimizerSimulation,
  computeUnitEconomics,
  freeTierMaxUnits,
  parseAppPilotMetrics,
} from '@brilliance/monetization-revenue-engine';

const free = { id: 'free', dailyQuota: 20, monthlyQuota: 300, topUpUnitsPerDay: 0 };

describe('freeTierMaxUnits', () => {
  it('takes the tighter quota and adds top-ups', () => {
    expect(freeTierMaxUnits(free)).toBe(300);
    expect(freeTierMaxUnits({ ...free, monthlyQuota: null })).toBe(600);
    expect(freeTierMaxUnits({ ...free, dailyQuota: null })).toBe(300);
    expect(freeTierMaxUnits({ ...free, topUpUnitsPerDay: 9 })).toBe(570);
    expect(freeTierMaxUnits({ ...free, topUpUnitsPerDay: -5 })).toBe(300);
    expect(freeTierMaxUnits({ ...free, dailyQuota: null, monthlyQuota: null })).toBeNull();
  });
});

describe('computeUnitEconomics', () => {
  const base = { currency: 'USD', monthlyActiveUsers: 1000, monthlyAdRevenue: 60, monthlySubscriptionRevenue: 240, monthlyAiCost: 120, monthlyAiUnits: 40_000 };

  it('computes per-user figures, cost per unit and recovery', () => {
    const r = computeUnitEconomics({ ...base, monthlyOtherCost: 30, monthlyOtherRevenue: 0 });
    expect(r).toMatchObject({
      users: 1000, monthlyRevenue: 300, monthlyCost: 150, arpu: 0.3, aiCostPerUser: 0.12, costPerUser: 0.15, marginPerUser: 0.15,
      aiCostShare: 0.4, costPerUnit: 0.003, recovery: { ratio: 200, targetRatio: 130, status: 'above_target' }, tiers: [], freeTier: null, recommendations: [],
    });
  });

  it('gives per-tier margins and flags a losing paid tier for price review', () => {
    const r = computeUnitEconomics({
      ...base,
      tiers: [
        { id: 'free', users: 900, monthlyNetRevenue: 60, monthlyUnits: 20_000 },
        { id: 'plus', users: 100, monthlyNetRevenue: 40, monthlyUnits: 20_000 },
        { id: 'pro', users: 10, monthlyNetRevenue: 200, monthlyAiCost: 5 },
        { id: 'team', users: 0, monthlyNetRevenue: 0 },
      ],
      freeTier: free,
    });
    expect(r.tiers).toEqual([
      { id: 'free', users: 900, revenuePerUser: 0.0667, aiCostPerUser: 0.0667, marginPerUser: 0, monthlyMargin: 0 },
      { id: 'plus', users: 100, revenuePerUser: 0.4, aiCostPerUser: 0.6, marginPerUser: -0.2, monthlyMargin: -20 },
      { id: 'pro', users: 10, revenuePerUser: 20, aiCostPerUser: 0.5, marginPerUser: 19.5, monthlyMargin: 195 },
      { id: 'team', users: 0, revenuePerUser: null, aiCostPerUser: null, marginPerUser: null, monthlyMargin: null },
    ]);
    expect(r.freeTier).toEqual({ id: 'free', maxUnitsPerUser: 300, worstCaseCostPerUser: 0.9, revenuePerUser: 0.0667, covered: false });
    expect(r.recommendations.map((x) => [x.action, x.target])).toEqual([['reduce_free_quota', 'free'], ['review_tier_price', 'plus']]);
    expect(r.recommendations[0]!.reason).toMatch(/rather than adding ads/);
  });

  it('asks for a bound when the free tier is unlimited, and for cost optimisation when AI dominates', () => {
    const r = computeUnitEconomics({ ...base, monthlyAiCost: 250, freeTier: { ...free, dailyQuota: null, monthlyQuota: null } });
    expect(r.freeTier).toMatchObject({ maxUnitsPerUser: null, worstCaseCostPerUser: null, covered: null });
    expect(r.recommendations.map((x) => x.action)).toEqual(['bound_free_quota', 'optimize_ai_cost']);
    expect(r.recommendations[1]!.reason).toMatch(/83% of revenue/);
  });

  it('handles no revenue, no users and an explicit cost per unit', () => {
    const r = computeUnitEconomics({ currency: 'USD', monthlyActiveUsers: 0, monthlyAdRevenue: 0, monthlySubscriptionRevenue: 0, monthlyAiCost: 10, costPerUnit: 0.01, freeTier: free });
    expect(r).toMatchObject({ arpu: null, aiCostPerUser: null, marginPerUser: null, aiCostShare: null, costPerUnit: 0.01, recovery: { status: 'below_break_even' } });
    expect(r.freeTier).toMatchObject({ worstCaseCostPerUser: 3, revenuePerUser: null, covered: null });
    expect(r.recommendations).toEqual([expect.objectContaining({ action: 'optimize_ai_cost', reason: expect.stringMatching(/no revenue yet/) })]);
    expect(computeUnitEconomics({ ...base, monthlyAiUnits: 0 }).costPerUnit).toBeNull();
    expect(computeUnitEconomics({ ...base, monthlyAiUnits: undefined, aiCostShareThreshold: 0.3 }).recommendations.map((x) => x.action)).toEqual(['optimize_ai_cost']);
  });

  it('never recommends anything that adds ads', () => {
    const r = computeUnitEconomics({ ...base, monthlyAdRevenue: 0, monthlySubscriptionRevenue: 1, monthlyAiCost: 500, freeTier: { ...free, topUpUnitsPerDay: 9 }, tiers: [{ id: 'free', users: 1000, monthlyNetRevenue: 0, monthlyUnits: 40_000 }] });
    for (const rec of r.recommendations) expect(rec.action).toMatch(/quota|optimize|price/);
  });

  it('rejects negative or non-finite input', () => {
    expect(() => computeUnitEconomics({ ...base, monthlyAiCost: -1 })).toThrow(RangeError);
    expect(() => computeUnitEconomics({ ...base, monthlyActiveUsers: Number.NaN })).toThrow(RangeError);
    expect(() => computeUnitEconomics({ ...base, tiers: [{ id: 'x', users: -1, monthlyNetRevenue: 0 }] })).toThrow(RangeError);
  });
});

const values = Object.fromEntries(APPPILOT_METRIC_KEYS.map((k) => [k, null])) as Record<string, number | null>;

describe('parseAppPilotMetrics', () => {
  it('reads a MetricsResult and keeps null as not collected', () => {
    const r = parseAppPilotMetrics({ appId: 'demo', snapshot: { asOf: '2026-12-01', values: { ...values, mau: 1200, aiCalls: 5000 } } });
    expect(r).toEqual({ ok: true, value: { appId: 'demo', asOf: '2026-12-01', values: { ...values, mau: 1200, aiCalls: 5000 }, source: 'apppilot' } });
    const nested = parseAppPilotMetrics({ snapshot: { appId: 'x', asOf: 'now', values } });
    expect(nested.ok && nested.value.appId).toBe('x');
    const none = parseAppPilotMetrics({ snapshot: { asOf: 'now', values } });
    expect(none.ok && none.value.appId).toBeNull();
  });

  it('rejects anything else', () => {
    expect(parseAppPilotMetrics(null)).toMatchObject({ ok: false, reason: /not an object/ });
    expect(parseAppPilotMetrics({})).toMatchObject({ ok: false, reason: /snapshot missing/ });
    expect(parseAppPilotMetrics({ snapshot: { values } })).toMatchObject({ ok: false, reason: /asOf/ });
    expect(parseAppPilotMetrics({ snapshot: { asOf: 'x' } })).toMatchObject({ ok: false, reason: /values is missing/ });
    expect(parseAppPilotMetrics({ snapshot: { asOf: 'x', values: { ...values, dau: -1 } } })).toMatchObject({ ok: false, reason: /values\.dau/ });
    const { mau: _m, ...withoutMau } = values;
    expect(parseAppPilotMetrics({ snapshot: { asOf: 'x', values: withoutMau } })).toMatchObject({ ok: false, reason: /values\.mau/ });
  });
});

function bcoReport(over: Record<string, unknown> = {}, lines?: unknown[]) {
  return {
    schemaVersion: '1.0.0', tool: { name: 'brilliance-cost-optimizer', version: '1.2.0' },
    simulation: {
      basis: 'assumed', isFixturePricing: false, currency: 'USD',
      scenarios: [
        { dau: 100, levels: { base: { current: { lines: [] } } } },
        { dau: 1000, levels: { base: { current: { lines: lines ?? [
          { label: 'chat (input tokens)', priceRef: 'openai/api/model-x/input-token', cost: 12.5, status: 'priced' },
          { label: 'chat (output tokens)', priceRef: 'openai/api/model-x/output-token', cost: 30, status: 'priced' },
          { label: 'summary (input tokens)', priceRef: '', cost: 1.25, status: 'priced' },
          { label: 'Firestore reads', priceRef: 'firebase/firestore//read', cost: 4, status: 'priced' },
          null,
        ] } } } },
      ],
      ...over,
    },
  };
}

describe('aiCostFromCostOptimizerSimulation', () => {
  it('sums the AI token lines of the scenario for the given DAU', () => {
    const r = aiCostFromCostOptimizerSimulation(bcoReport(), 1000);
    expect(r).toMatchObject({ ok: true, value: { monthlyAiCost: 43.75, currency: 'USD', basis: 'assumed', dau: 1000, sourceVersion: '1.2.0' } });
    expect(r.ok && r.value.lines.map((l) => l.label)).toEqual(['chat (input tokens)', 'chat (output tokens)', 'summary (input tokens)']);
    expect(aiCostFromCostOptimizerSimulation(bcoReport({ basis: 'measured', currency: undefined }), 1000)).toMatchObject({ ok: true, value: { basis: 'measured', currency: 'USD' } });
  });

  it('refuses reports it cannot trust', () => {
    expect(aiCostFromCostOptimizerSimulation(null, 1)).toMatchObject({ ok: false, reason: /not an object/ });
    expect(aiCostFromCostOptimizerSimulation({ tool: { name: 'other' } }, 1)).toMatchObject({ ok: false, reason: /not a brilliance/ });
    expect(aiCostFromCostOptimizerSimulation({ ...bcoReport(), schemaVersion: '2.0.0' }, 1)).toMatchObject({ ok: false, reason: /schemaVersion/ });
    expect(aiCostFromCostOptimizerSimulation({ ...bcoReport(), simulation: null }, 1)).toMatchObject({ ok: false, reason: /no simulation/ });
    expect(aiCostFromCostOptimizerSimulation(bcoReport({ isFixturePricing: true }), 1000)).toMatchObject({ ok: false, reason: /fixture/ });
    expect(aiCostFromCostOptimizerSimulation(bcoReport({ basis: 'fixture' }), 1000)).toMatchObject({ ok: false, reason: /fixture/ });
    expect(aiCostFromCostOptimizerSimulation(bcoReport({ basis: 'guess' }), 1000)).toMatchObject({ ok: false, reason: /basis is unknown/ });
    expect(aiCostFromCostOptimizerSimulation(bcoReport(), 500)).toMatchObject({ ok: false, reason: 'no scenario for DAU 500 (have: 100, 1000)' });
    expect(aiCostFromCostOptimizerSimulation(bcoReport({ scenarios: 'x' }), 500)).toMatchObject({ ok: false, reason: /have: none/ });
    expect(aiCostFromCostOptimizerSimulation(bcoReport({ scenarios: [{ dau: 5, levels: {} }] }), 5)).toMatchObject({ ok: false, reason: /no base-level/ });
    expect(aiCostFromCostOptimizerSimulation(bcoReport(), 100)).toMatchObject({ ok: false, reason: /no AI lines/ });
    expect(aiCostFromCostOptimizerSimulation(bcoReport({}, [{ label: 'chat (output tokens)', priceRef: 'a/b/c/output-token', cost: null, status: 'unknown-price' }]), 1000))
      .toMatchObject({ ok: false, reason: /no known price/ });
    expect(aiCostFromCostOptimizerSimulation({ ...bcoReport(), tool: { name: 'brilliance-cost-optimizer' } }, 1000)).toMatchObject({ ok: true, value: { sourceVersion: 'unknown' } });
  });

  it('reads the simulation where a real report keeps it, cost.simulation', () => {
    const { simulation, ...rest } = bcoReport();
    const real = { ...rest, cost: { currency: 'USD', basis: 'assumed', monthlyCurrent: 9, simulation } };
    expect(aiCostFromCostOptimizerSimulation(real, 1000)).toMatchObject({ ok: true, value: { monthlyAiCost: 43.75, dau: 1000 } });
    expect(aiCostFromCostOptimizerSimulation({ ...real, simulation: { basis: 'fixture' } }, 1000)).toMatchObject({ ok: true, value: { monthlyAiCost: 43.75 } });
    expect(aiCostFromCostOptimizerSimulation({ ...rest, cost: { simulation: null } }, 1000)).toMatchObject({ ok: false, reason: /no simulation/ });
  });

  it('counts every line of category "ai", not only tokens, and refuses one without a price', () => {
    const lines = [
      { label: 'chat (input tokens)', category: 'ai', priceRef: 'a/b/c/input-token', cost: 10, status: 'priced' },
      { label: 'speech (audio-minute)', category: 'ai', priceRef: 'gcp/speech-to-text/standard/audio-minute', cost: 216, status: 'priced' },
      { label: 'reads', category: 'firebase', priceRef: 'firebase/firestore/document-read', cost: 4, status: 'priced' },
    ];
    expect(aiCostFromCostOptimizerSimulation(bcoReport({}, lines), 1000)).toMatchObject({ ok: true, value: { monthlyAiCost: 226 } });
    expect(aiCostFromCostOptimizerSimulation(bcoReport({}, [...lines, { label: 'video', category: 'ai', priceRef: 'x', cost: null, status: 'unknown-price' }]), 1000)).toMatchObject({ ok: false, reason: 'AI line "video" has no known price' });
  });

  it('refuses measured usage that cost-optimizer marks as incomplete', () => {
    expect(aiCostFromCostOptimizerSimulation(bcoReport({ basis: 'measured', usageCoverage: { complete: false, missing: ['no Anthropic bill', 'calls without a model'] } }), 1000))
      .toMatchObject({ ok: false, reason: /incomplete: no Anthropic bill; calls without a model/ });
    expect(aiCostFromCostOptimizerSimulation(bcoReport({ basis: 'measured', usageCoverage: { complete: false } }), 1000)).toMatchObject({ ok: false, reason: /incomplete/ });
    expect(aiCostFromCostOptimizerSimulation(bcoReport({ basis: 'measured', usageCoverage: { complete: true, missing: [] } }), 1000)).toMatchObject({ ok: true });
  });
});

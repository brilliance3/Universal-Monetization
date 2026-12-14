import { describe, expect, it } from 'vitest';
import { computeCostRecovery, parseCostOptimizerReport, recommendPolicy, type WindowMetrics } from '@brilliance/monetization-revenue-engine';

describe('computeCostRecovery', () => {
  it('reproduces the spec §10.3 example (cost 50 000, net 75 000, target 130 %)', () => {
    expect(computeCostRecovery({ monthlyCost: 50_000, monthlyNetRevenue: 75_000, targetRatio: 130 })).toEqual({
      ratio: 150, targetRatio: 130, targetRevenue: 65_000, surplus: 25_000, gapToTarget: 10_000, status: 'above_target',
    });
  });

  it('classifies bands', () => {
    expect(computeCostRecovery({ monthlyCost: 100, monthlyNetRevenue: 80 }).status).toBe('below_break_even');
    expect(computeCostRecovery({ monthlyCost: 100, monthlyNetRevenue: 110 }).status).toBe('on_target_band');
    expect(computeCostRecovery({ monthlyCost: 100, monthlyNetRevenue: 130 }).status).toBe('above_target');
    expect(computeCostRecovery({ monthlyCost: 0, monthlyNetRevenue: 10 })).toMatchObject({ ratio: null, status: 'no_cost' });
  });

  it('reproduces the console mock values (spec §17)', () => {
    expect(computeCostRecovery({ monthlyCost: 142_000, monthlyNetRevenue: 385_000 }).ratio).toBe(271.1);
  });

  it('rejects invalid input', () => {
    expect(() => computeCostRecovery({ monthlyCost: -1, monthlyNetRevenue: 0 })).toThrow(RangeError);
    expect(() => computeCostRecovery({ monthlyCost: 1, monthlyNetRevenue: Number.NaN })).toThrow(RangeError);
    expect(() => computeCostRecovery({ monthlyCost: 1, monthlyNetRevenue: 1, targetRatio: 0 })).toThrow(RangeError);
  });
});

describe('recommendPolicy', () => {
  const enough: WindowMetrics = { days: 30, impressions: 5000 };
  const week: WindowMetrics = { days: 7, impressions: 1200 };
  const run = (net: number, cost: number, o: Partial<Parameters<typeof recommendPolicy>[0]> = {}) =>
    recommendPolicy({ monthlyNetRevenue: net, monthlyCost: cost, last7d: week, last30d: enough, ...o });

  it('keeps the safe policy when data is insufficient', () => {
    expect(run(200, 100, { last30d: { days: 10, impressions: 50 } })[0]!.action).toBe('keep_safe_policy');
  });
  it('disables forced ads when there is no cost', () => {
    expect(run(10, 0)[0]).toMatchObject({ action: 'disable_forced_ads', direction: 'reduce', autoApplicable: true });
  });
  it('below break-even asks for review and never auto-expands', () => {
    expect(run(50, 100)[0]).toMatchObject({ action: 'review_cost_and_monetization', requiresApproval: true, autoApplicable: false });
  });
  it('keeps the current policy within 100–130 %', () => {
    expect(run(115, 100)[0]!.action).toBe('keep_current_policy');
  });
  it('reduces ads above target', () => {
    expect(run(200, 100)[0]).toMatchObject({ action: 'reduce_forced_ad_frequency', requiresApproval: false });
  });
  it('reduces ads when retention falls, without duplicating the reduction', () => {
    const r = run(200, 100, { last7d: { ...week, retentionRate: 20 }, last30d: { ...enough, retentionRate: 25 } });
    expect(r.filter((x) => x.action === 'reduce_forced_ad_frequency')).toHaveLength(1);
    expect(r[0]!.reason).toMatch(/retention/);
  });
  it('disables placements with rising complaints and suspends failing providers', () => {
    const r = run(115, 100, {
      providerId: 'admob',
      last7d: { ...week, sdkErrorRate: 15, complaintsByPlacement: { game_completed: 3, home: 1, new_spot: 1 } },
      last30d: { ...enough, complaintsByPlacement: { game_completed: 1, home: 1 } },
    });
    expect(r.map((x) => x.action)).toEqual(['suspend_provider', 'disable_placement', 'disable_placement']);
    expect(r[0]!.target).toBe('admob');
    expect(r.map((x) => x.target)).toContain('new_spot');
  });
  it('never emits an expansion that is auto-applicable', () => {
    for (const [net, cost] of [[0, 100], [50, 100], [100, 100], [500, 100], [10, 0]]) {
      for (const rec of run(net!, cost!)) expect(rec.direction === 'expand_review' ? !rec.autoApplicable && rec.requiresApproval : true).toBe(true);
    }
  });
});

describe('parseCostOptimizerReport', () => {
  const report = { schemaVersion: '1.0.0', tool: { name: 'brilliance-cost-optimizer', version: '0.4.0' }, generatedAt: '2026-12-01T00:00:00Z', cost: { currency: 'KRW', basis: 'measured', monthlyCurrent: 42_000 } };
  it('reads monthly cost', () => {
    expect(parseCostOptimizerReport(report)).toEqual({ ok: true, value: { monthlyCost: 42_000, currency: 'KRW', basis: 'measured', source: 'brilliance-cost-optimizer', sourceVersion: '0.4.0', generatedAt: '2026-12-01T00:00:00Z' } });
  });
  it('rejects foreign or unsupported reports', () => {
    expect(parseCostOptimizerReport(null)).toMatchObject({ ok: false });
    expect(parseCostOptimizerReport({ ...report, tool: { name: 'other' } })).toMatchObject({ ok: false, reason: /not a/ });
    expect(parseCostOptimizerReport({ ...report, schemaVersion: '2.0.0' })).toMatchObject({ ok: false, reason: /schemaVersion/ });
    expect(parseCostOptimizerReport({ ...report, cost: { monthlyCurrent: null } })).toMatchObject({ ok: false });
  });
  it('defaults currency, basis and metadata', () => {
    const r = parseCostOptimizerReport({ schemaVersion: '1.2.0', tool: { name: 'brilliance-cost-optimizer' }, cost: { monthlyCurrent: 1, basis: 'weird' } });
    expect(r).toMatchObject({ ok: true, value: { currency: 'USD', basis: 'unknown', sourceVersion: 'unknown', generatedAt: null } });
  });
});

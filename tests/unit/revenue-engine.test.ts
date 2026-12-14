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
    expect(parseCostOptimizerReport(report)).toEqual({ ok: true, value: { monthlyCost: 42_000, monthlyOptimized: null, monthlySavings: null, currency: 'KRW', basis: 'measured', source: 'brilliance-cost-optimizer', sourceVersion: '0.4.0', generatedAt: '2026-12-01T00:00:00Z' } });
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

describe('revenue data (Phase 4)', async () => {
  const { bigQueryAdRevenueSql, parseAdMobNetworkReport, parseBigQueryRevenueRows, parseRevenueFile, summarizeRevenue } = await import('@brilliance/monetization-revenue-engine');
  const { admobNetworkReport, bigQueryRows } = await import('../fixtures/revenue.js');

  it('parses an AdMob network report (micros → currency units, formats lower-cased)', () => {
    const r = parseAdMobNetworkReport(admobNetworkReport(2));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toMatchObject({ source: 'admob-network-report', basis: 'estimated' });
    expect(r.value.rows).toHaveLength(4);
    expect(r.value.rows[0]).toEqual({ date: '2026-11-01', format: 'rewarded', adUnit: 'ca-app-pub-3940256099942544/5224354917', earnings: 3, currency: 'USD', impressions: 400 });
    expect(r.value.rows[1]!.adUnit).toBeNull();
  });

  it('rejects malformed AdMob reports', () => {
    expect(parseAdMobNetworkReport({}).ok).toBe(false);
    expect(parseAdMobNetworkReport([]).ok).toBe(false);
    expect(parseAdMobNetworkReport([{ row: {} }]).ok).toBe(false);
    expect(parseAdMobNetworkReport([{ header: {} }]).ok).toBe(false);
    const noDate = [{ header: { localizationSettings: { currencyCode: 'USD' } } }, { row: { dimensionValues: {}, metricValues: { ESTIMATED_EARNINGS: { microsValue: '1' } } } }];
    expect(parseAdMobNetworkReport(noDate)).toMatchObject({ ok: false, reason: expect.stringMatching(/row 1/) });
    const badDate = [{ header: { localizationSettings: { currencyCode: 'USD' } } }, { row: { dimensionValues: { DATE: { value: '20261340' } }, metricValues: { ESTIMATED_EARNINGS: { microsValue: '1' } } } }];
    expect(parseAdMobNetworkReport(badDate).ok).toBe(false);
    const noMetrics = [{ header: { localizationSettings: { currencyCode: 'USD' } } }, { row: { dimensionValues: { DATE: { value: '20261101' } } } }];
    expect(parseAdMobNetworkReport(noMetrics).ok).toBe(false);
    const noImpr = [{ header: { localizationSettings: { currencyCode: 'USD' } } }, { row: { dimensionValues: { DATE: { value: '20261101' } }, metricValues: { ESTIMATED_EARNINGS: { microsValue: 5 } } } }];
    expect(parseAdMobNetworkReport(noImpr)).toMatchObject({ ok: true, value: { rows: [{ impressions: 0, earnings: 0.000005, format: null }] } });
  });

  it('parses BigQuery rows and normalised files', () => {
    const r = parseBigQueryRevenueRows(bigQueryRows);
    expect(r).toMatchObject({ ok: true, value: { source: 'bigquery-ad-impressions', rows: [{ format: 'rewarded', earnings: 2.5, impressions: 300 }, {}, { format: null, adUnit: null }] } });
    expect(parseBigQueryRevenueRows({}).ok).toBe(false);
    expect(parseBigQueryRevenueRows([{ date: '2026-11-01', revenue: 'x', currency: 'USD' }]).ok).toBe(false);
    expect(parseBigQueryRevenueRows([null]).ok).toBe(false);
    expect(parseBigQueryRevenueRows([{ date: '2026-11-01', revenue: Infinity, currency: 'USD' }]).ok).toBe(false);
    expect(parseBigQueryRevenueRows([{ date: '2026-11-01', revenue: '', currency: 'USD' }]).ok).toBe(false);
    expect(parseBigQueryRevenueRows([{ date: 20261101, revenue: 1, currency: 'USD' }]).ok).toBe(false);

    expect(parseRevenueFile(admobNetworkReport(1))).toMatchObject({ ok: true, value: { source: 'admob-network-report' } });
    expect(parseRevenueFile(bigQueryRows)).toMatchObject({ ok: true, value: { source: 'bigquery-ad-impressions' } });
    expect(parseRevenueFile({ basis: 'confirmed', rows: [{ date: '2026-11-01', format: 'iap', earnings: 10, currency: 'KRW' }] }))
      .toMatchObject({ ok: true, value: { source: 'normalized', basis: 'confirmed', rows: [{ earnings: 10, impressions: 0 }] } });
    expect(parseRevenueFile({ rows: [{ date: '2026-11-01', earnings: 1, currency: 'KRW' }] })).toMatchObject({ ok: true, value: { basis: 'assumed' } });
    expect(parseRevenueFile({ rows: [7] }).ok).toBe(false);
    expect(parseRevenueFile('x').ok).toBe(false);
  });

  it('summarises by format and extrapolates to 30 days', () => {
    const rows = parseAdMobNetworkReport(admobNetworkReport(10));
    if (!rows.ok) throw new Error(rows.reason);
    const s = summarizeRevenue(rows.value.rows);
    expect(s).toMatchObject({ ok: true, value: { currency: 'USD', from: '2026-11-01', to: '2026-11-10', spanDays: 10, daysWithData: 10, earnings: 40, impressions: 5000, ecpm: 8, monthlyEstimate: 120 } });
    if (!s.ok) return;
    expect(s.value.byFormat).toEqual([
      { format: 'rewarded', earnings: 30, impressions: 4000, ecpm: 7.5 },
      { format: 'interstitial', earnings: 10, impressions: 1000, ecpm: 10 },
    ]);
    const gaps = summarizeRevenue([{ date: '2026-11-01', format: null, adUnit: null, earnings: 0, currency: 'USD', impressions: 0 }, { date: '2026-11-03', format: null, adUnit: null, earnings: 0, currency: 'USD', impressions: 0 }]);
    expect(gaps).toMatchObject({ ok: true, value: { spanDays: 3, daysWithData: 2, ecpm: null, byFormat: [{ format: 'unknown', ecpm: null }] } });
    // equal earnings sort by name
    const tie = summarizeRevenue([{ date: '2026-11-01', format: 'b', adUnit: null, earnings: 1, currency: 'USD', impressions: 1 }, { date: '2026-11-01', format: 'a', adUnit: null, earnings: 1, currency: 'USD', impressions: 1 }]);
    expect(tie.ok && tie.value.byFormat.map((f) => f.format)).toEqual(['a', 'b']);
  });

  it('refuses empty data and mixed currencies', () => {
    expect(summarizeRevenue([])).toEqual({ ok: false, reason: 'no revenue rows' });
    const mixed = summarizeRevenue([
      { date: '2026-11-01', format: null, adUnit: null, earnings: 1, currency: 'USD', impressions: 1 },
      { date: '2026-11-01', format: null, adUnit: null, earnings: 1, currency: 'KRW', impressions: 1 },
    ]);
    expect(mixed).toMatchObject({ ok: false, reason: expect.stringMatching(/mixed currencies/) });
  });

  it('builds BigQuery SQL from validated inputs only', () => {
    const sql = bigQueryAdRevenueSql('my-project.analytics_123456', '2026-11-01', '2026-11-30');
    expect(sql).toContain('FROM `my-project.analytics_123456.events_*`');
    expect(sql).toContain("_TABLE_SUFFIX BETWEEN '20261101' AND '20261130'");
    expect(sql).toContain("event_name = 'ad_impression'");
    expect(() => bigQueryAdRevenueSql('x; DROP TABLE y', '2026-11-01', '2026-11-30')).toThrow(RangeError);
    expect(() => bigQueryAdRevenueSql('my-project.ds', '2026-11-30', '2026-11-01')).toThrow(RangeError);
    expect(() => bigQueryAdRevenueSql('my-project.ds', '20261101', '2026-11-30')).toThrow(RangeError);
    expect(() => bigQueryAdRevenueSql('my-project.ds', "2026-11-01' OR '1", '2026-11-30')).toThrow(RangeError);
  });

  it('reads cost-optimizer savings', () => {
    const r = parseCostOptimizerReport({ schemaVersion: '1.0.0', tool: { name: 'brilliance-cost-optimizer', version: '1' }, cost: { monthlyCurrent: 100, monthlyOptimized: 80, monthlySavings: 20 } });
    expect(r).toMatchObject({ ok: true, value: { monthlyCost: 100, monthlyOptimized: 80, monthlySavings: 20 } });
    const n = parseCostOptimizerReport({ schemaVersion: '1.0.0', tool: { name: 'brilliance-cost-optimizer' }, cost: { monthlyCurrent: 100, monthlyOptimized: null } });
    expect(n).toMatchObject({ ok: true, value: { monthlyOptimized: null, monthlySavings: null } });
  });
});

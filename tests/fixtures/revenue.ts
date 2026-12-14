/**
 * Revenue export fixtures. The AdMob shape follows the AdMob API v1
 * `networkReport:generate` response as documented (header / row… / footer); it was not
 * captured from a live account. Figures are invented.
 */
export function admobNetworkReport(days: number, opts: { currency?: string; perDayMicros?: number } = {}): unknown[] {
  const rows = [];
  for (let d = 1; d <= days; d++) {
    const date = `202611${String(d).padStart(2, '0')}`;
    rows.push({ row: { dimensionValues: { DATE: { value: date }, FORMAT: { value: 'REWARDED' }, AD_UNIT: { value: 'ca-app-pub-3940256099942544/5224354917', displayLabel: 'Rewarded' } }, metricValues: { ESTIMATED_EARNINGS: { microsValue: String(opts.perDayMicros ?? 3_000_000) }, IMPRESSIONS: { integerValue: '400' } } } });
    rows.push({ row: { dimensionValues: { DATE: { value: date }, FORMAT: { value: 'INTERSTITIAL' } }, metricValues: { ESTIMATED_EARNINGS: { microsValue: '1000000' }, IMPRESSIONS: { integerValue: '100' } } } });
  }
  return [
    { header: { dateRange: { startDate: { year: 2026, month: 11, day: 1 }, endDate: { year: 2026, month: 11, day: days } }, localizationSettings: { currencyCode: opts.currency ?? 'USD' } } },
    ...rows,
    { footer: { matchingRowCount: String(rows.length) } },
  ];
}

/** `bq query --format=json` output of `bigQueryAdRevenueSql` (all values as strings). */
export const bigQueryRows = [
  { date: '2026-11-01', ad_format: 'Rewarded', ad_unit: 'rewarded_main', currency: 'USD', revenue: '2.5', impressions: '300' },
  { date: '2026-11-02', ad_format: 'Rewarded', ad_unit: 'rewarded_main', currency: 'USD', revenue: '1.5', impressions: '200' },
  { date: '2026-11-02', ad_format: null, ad_unit: null, currency: 'USD', revenue: '0', impressions: '0' },
];

export const costOptimizerReport = (monthlyCurrent: number, monthlyOptimized: number | null = null, currency = 'USD') => JSON.stringify({
  schemaVersion: '1.0.0',
  tool: { name: 'brilliance-cost-optimizer', version: '1.2.0' },
  generatedAt: '2026-12-01T00:00:00Z',
  cost: { currency, basis: 'measured', monthlyCurrent, monthlyOptimized, monthlySavings: monthlyOptimized === null ? null : monthlyCurrent - monthlyOptimized, savingPercentage: null, pricingDatasetVersion: null, simulation: null },
});

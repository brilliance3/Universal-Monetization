/**
 * Revenue data normalisation (Phase 4). Pure functions: the CLI reads the files, this module
 * only parses and summarises them. Nothing here calls a network or a reporting API.
 */
import type { Basis, ParseResult } from './index.js';

/** One normalised revenue row: one day × (optionally) one format / ad unit. */
export interface RevenueRow {
  /** ISO date, `YYYY-MM-DD`. */
  date: string;
  /** Lower-case ad format (`rewarded`, `interstitial`, …) or null when the source does not split by format. */
  format: string | null;
  adUnit: string | null;
  /** Earnings in currency units (not micros). */
  earnings: number;
  currency: string;
  impressions: number;
}

export type RevenueSource = 'admob-network-report' | 'bigquery-ad-impressions' | 'normalized';

export interface RevenueDataset {
  source: RevenueSource;
  /** AdMob and GA4 figures are estimates until the monthly payment is finalised (spec §10.2). */
  basis: Basis;
  rows: RevenueRow[];
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isoDate(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  const s = compact ? `${compact[1]}-${compact[2]}-${compact[3]}` : v;
  if (!DATE_RE.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) return null;
  return s;
}

function toNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/**
 * AdMob API v1 `accounts.networkReport.generate` response: a JSON array of
 * `{header}`, `{row}`…, `{footer}`. Rows need the `DATE` dimension and the
 * `ESTIMATED_EARNINGS` metric; `FORMAT`, `AD_UNIT` and `IMPRESSIONS` are used when present.
 */
export function parseAdMobNetworkReport(json: unknown): ParseResult<RevenueDataset> {
  if (!Array.isArray(json) || json.length === 0) return { ok: false, reason: 'not an AdMob network report (expected a JSON array)' };
  const header = obj(obj(json[0])?.['header']);
  if (!header) return { ok: false, reason: 'not an AdMob network report (first element has no header)' };
  const currency = str(obj(header['localizationSettings'])?.['currencyCode']);
  if (!currency) return { ok: false, reason: 'header.localizationSettings.currencyCode is missing' };
  const rows: RevenueRow[] = [];
  for (let i = 1; i < json.length; i++) {
    const row = obj(obj(json[i])?.['row']);
    if (!row) continue; // footer
    const dims = obj(row['dimensionValues']) ?? {};
    const metrics = obj(row['metricValues']) ?? {};
    const date = isoDate(obj(dims['DATE'])?.['value']);
    const micros = toNumber(obj(metrics['ESTIMATED_EARNINGS'])?.['microsValue']);
    if (!date || micros === null) return { ok: false, reason: `row ${i}: DATE and ESTIMATED_EARNINGS are required` };
    const format = str(obj(dims['FORMAT'])?.['value']);
    rows.push({
      date,
      format: format ? format.toLowerCase() : null,
      adUnit: str(obj(dims['AD_UNIT'])?.['value']),
      earnings: micros / 1_000_000,
      currency,
      impressions: toNumber(obj(metrics['IMPRESSIONS'])?.['integerValue']) ?? 0,
    });
  }
  return { ok: true, value: { source: 'admob-network-report', basis: 'estimated', rows } };
}

/**
 * Rows produced by {@link bigQueryAdRevenueSql} and exported with `bq query --format=json`
 * (every value may arrive as a string).
 */
export function parseBigQueryRevenueRows(json: unknown): ParseResult<RevenueDataset> {
  if (!Array.isArray(json)) return { ok: false, reason: 'expected a JSON array of rows' };
  const rows: RevenueRow[] = [];
  for (const [i, raw] of json.entries()) {
    const r = obj(raw);
    const date = isoDate(r?.['date']);
    const revenue = toNumber(r?.['revenue']);
    const currency = str(r?.['currency']);
    if (!r || !date || revenue === null || !currency) return { ok: false, reason: `row ${i}: date, revenue and currency are required` };
    const format = str(r['ad_format']);
    rows.push({ date, format: format ? format.toLowerCase() : null, adUnit: str(r['ad_unit']), earnings: revenue, currency, impressions: toNumber(r['impressions']) ?? 0 });
  }
  return { ok: true, value: { source: 'bigquery-ad-impressions', basis: 'estimated', rows } };
}

/** Recognise one of the supported revenue file shapes. */
export function parseRevenueFile(json: unknown): ParseResult<RevenueDataset> {
  if (Array.isArray(json)) {
    return obj(json[0])?.['header'] !== undefined ? parseAdMobNetworkReport(json) : parseBigQueryRevenueRows(json);
  }
  const o = obj(json);
  if (o && Array.isArray(o['rows'])) {
    const parsed = parseBigQueryRevenueRows(
      (o['rows'] as unknown[]).map((r) => {
        const x = obj(r) ?? {};
        return { date: x['date'], ad_format: x['format'], ad_unit: x['adUnit'], currency: x['currency'], revenue: x['earnings'], impressions: x['impressions'] };
      }),
    );
    if (!parsed.ok) return parsed;
    const basis = ['assumed', 'estimated', 'measured', 'confirmed'].includes(String(o['basis'])) ? (o['basis'] as Basis) : 'assumed';
    return { ok: true, value: { source: 'normalized', basis, rows: parsed.value.rows } };
  }
  return { ok: false, reason: 'unrecognised revenue file (expected an AdMob network report, BigQuery rows or {rows: [...]})' };
}

export interface FormatSummary {
  format: string;
  earnings: number;
  impressions: number;
  /** Earnings per 1 000 impressions; null without impressions. */
  ecpm: number | null;
}

export interface RevenueSummary {
  currency: string;
  from: string;
  to: string;
  /** Calendar days between from and to, inclusive. */
  spanDays: number;
  /** Days that have at least one row. */
  daysWithData: number;
  earnings: number;
  impressions: number;
  ecpm: number | null;
  /** Earnings scaled to 30 days. An extrapolation when spanDays < 30. */
  monthlyEstimate: number;
  byFormat: FormatSummary[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function summarizeRevenue(rows: readonly RevenueRow[]): ParseResult<RevenueSummary> {
  if (rows.length === 0) return { ok: false, reason: 'no revenue rows' };
  const currencies = [...new Set(rows.map((r) => r.currency))];
  if (currencies.length > 1) return { ok: false, reason: `mixed currencies (${currencies.join(', ')}); no conversion is done` };
  const dates = [...new Set(rows.map((r) => r.date))].sort();
  const from = dates[0]!;
  const to = dates[dates.length - 1]!;
  const spanDays = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  const formats = new Map<string, { earnings: number; impressions: number }>();
  let earnings = 0;
  let impressions = 0;
  for (const r of rows) {
    earnings += r.earnings;
    impressions += r.impressions;
    const key = r.format ?? 'unknown';
    const f = formats.get(key) ?? { earnings: 0, impressions: 0 };
    f.earnings += r.earnings;
    f.impressions += r.impressions;
    formats.set(key, f);
  }
  const ecpm = (e: number, i: number) => (i > 0 ? r2((e / i) * 1000) : null);
  return {
    ok: true,
    value: {
      currency: currencies[0]!,
      from,
      to,
      spanDays,
      daysWithData: dates.length,
      earnings: r2(earnings),
      impressions,
      ecpm: ecpm(earnings, impressions),
      monthlyEstimate: r2((earnings / spanDays) * 30),
      byFormat: [...formats.entries()]
        .map(([format, f]) => ({ format, earnings: r2(f.earnings), impressions: f.impressions, ecpm: ecpm(f.earnings, f.impressions) }))
        .sort((a, b) => b.earnings - a.earnings || a.format.localeCompare(b.format)),
    },
  };
}

const TABLE_RE = /^[a-z][a-z0-9-]{4,61}[a-z0-9]\.[A-Za-z0-9_]{1,1024}$/;

/**
 * SQL over the Google Analytics for Firebase BigQuery export (`events_*`) that sums the
 * `ad_impression` events AdMob logs when the AdMob app is linked to Firebase.
 * The CLI only prints it; you run it in your own project. Inputs are validated, not escaped.
 */
export function bigQueryAdRevenueSql(dataset: string, from: string, to: string): string {
  if (!TABLE_RE.test(dataset)) throw new RangeError('dataset must look like "project-id.analytics_123456789"');
  if (!isoDate(from) || !isoDate(to) || !DATE_RE.test(from) || !DATE_RE.test(to) || from > to) {
    throw new RangeError('from/to must be YYYY-MM-DD with from <= to');
  }
  const param = (key: string, expr = 'value.string_value') => `(SELECT ${expr} FROM UNNEST(event_params) WHERE key = '${key}')`;
  return [
    '-- Ad revenue from Firebase Analytics ad_impression events (estimated earnings).',
    'SELECT',
    "  FORMAT_DATE('%Y-%m-%d', PARSE_DATE('%Y%m%d', event_date)) AS date,",
    `  ${param('ad_format')} AS ad_format,`,
    `  ${param('ad_unit_name')} AS ad_unit,`,
    `  ${param('currency')} AS currency,`,
    `  SUM(${param('value', 'COALESCE(value.double_value, value.float_value, CAST(value.int_value AS FLOAT64))')}) AS revenue,`,
    '  COUNT(*) AS impressions',
    `FROM \`${dataset}.events_*\``,
    `WHERE _TABLE_SUFFIX BETWEEN '${from.replaceAll('-', '')}' AND '${to.replaceAll('-', '')}'`,
    "  AND event_name = 'ad_impression'",
    'GROUP BY 1, 2, 3, 4',
    'ORDER BY 1, 2, 3',
  ].join('\n');
}

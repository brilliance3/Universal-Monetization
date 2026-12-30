/**
 * Cost-recovery calculation and rule-based policy recommendation (spec §10).
 * Pure functions only: no I/O, no AI calls, fully deterministic.
 */

export type Basis = 'unknown' | 'assumed' | 'estimated' | 'measured' | 'confirmed' | 'fixture';

export interface Money {
  amount: number;
  currency: string;
  /** Where the figure comes from. Revenue reports lag, so estimated and confirmed are kept apart (spec §10.2). */
  basis: Basis;
}

export interface CostRecoveryInput {
  /** Monthly net revenue (after store/network fees). */
  monthlyNetRevenue: number;
  monthlyCost: number;
  /** Target ratio in percent. Default 130. */
  targetRatio?: number;
}

export type RecoveryStatus = 'no_cost' | 'below_break_even' | 'on_target_band' | 'above_target';

export interface CostRecoveryResult {
  /** net / cost × 100, rounded to 1 decimal. `null` when cost is 0. */
  ratio: number | null;
  targetRatio: number;
  targetRevenue: number;
  /** Net revenue minus cost. */
  surplus: number;
  /** Net revenue minus target revenue (positive = above target). */
  gapToTarget: number;
  status: RecoveryStatus;
}

function round(n: number, digits = 0): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export function computeCostRecovery(input: CostRecoveryInput): CostRecoveryResult {
  const target = input.targetRatio ?? 130;
  const { monthlyNetRevenue: net, monthlyCost: cost } = input;
  if (![net, cost, target].every(Number.isFinite) || cost < 0 || target <= 0) {
    throw new RangeError('revenue, cost and target must be finite; cost >= 0; target > 0');
  }
  const targetRevenue = round((cost * target) / 100, 2);
  const ratio = cost === 0 ? null : round((net / cost) * 100, 1);
  let status: RecoveryStatus;
  if (cost === 0) status = 'no_cost';
  else if (ratio! < 100) status = 'below_break_even';
  else if (ratio! < target) status = 'on_target_band';
  else status = 'above_target';
  return { ratio, targetRatio: target, targetRevenue, surplus: round(net - cost, 2), gapToTarget: round(net - targetRevenue, 2), status };
}

// ---------------------------------------------------------------------------
// Recommendations (spec §10.4)
// ---------------------------------------------------------------------------

export type RecommendationAction =
  | 'keep_safe_policy'
  | 'disable_forced_ads'
  | 'review_cost_and_monetization'
  | 'keep_current_policy'
  | 'reduce_forced_ad_frequency'
  | 'disable_placement'
  | 'suspend_provider';

export interface Recommendation {
  action: RecommendationAction;
  reason: string;
  /** Direction of the change relative to current ad load. */
  direction: 'reduce' | 'none' | 'expand_review';
  /** Expansion is never automatic: it always needs administrator approval. */
  requiresApproval: boolean;
  /** Reductions and emergency stops may be auto-applied within a pre-approved scope. */
  autoApplicable: boolean;
  target?: string;
}

export interface WindowMetrics {
  /** Days of data actually covered by the window. */
  days: number;
  impressions: number;
  /** Day-N retention in percent (e.g. D7). Optional. */
  retentionRate?: number;
  /** Ad-related complaints per 1 000 DAU. */
  adComplaintRate?: number;
  /** Provider error rate in percent of requests. */
  sdkErrorRate?: number;
  /** Complaints per placement id per 1 000 DAU. */
  complaintsByPlacement?: Record<string, number>;
}

export interface RecommendationInput {
  monthlyNetRevenue: number;
  monthlyCost: number;
  targetRatio?: number;
  last7d: WindowMetrics;
  last30d: WindowMetrics;
  providerId?: string;
  thresholds?: Partial<RecommendationThresholds>;
}

export interface RecommendationThresholds {
  minDays7: number;
  minDays30: number;
  minImpressions30: number;
  /** Retention drop (percentage points, 7d vs 30d) that triggers a reduction. */
  retentionDropPts: number;
  /** Relative increase of complaint rate (7d vs 30d) that triggers a placement disable. */
  complaintIncreaseRatio: number;
  /** SDK error rate (%) that triggers provider suspension. */
  sdkErrorRatePct: number;
}

export const DEFAULT_THRESHOLDS: RecommendationThresholds = {
  minDays7: 7,
  minDays30: 28,
  minImpressions30: 1000,
  retentionDropPts: 3,
  complaintIncreaseRatio: 1.5,
  sdkErrorRatePct: 10,
};

/**
 * Deterministic recommendations. Constraints from spec §10.4:
 *  - analyses 7-day and 30-day windows together;
 *  - insufficient samples → no policy change;
 *  - expansion always requires approval; reductions may be auto-applied;
 *  - never touches child-protection or gameplay-blocking rules (no action exists for that).
 */
export function recommendPolicy(input: RecommendationInput): Recommendation[] {
  const t = { ...DEFAULT_THRESHOLDS, ...input.thresholds };
  const out: Recommendation[] = [];
  const reduce = (action: RecommendationAction, reason: string, target?: string): Recommendation => ({
    action, reason, direction: 'reduce', requiresApproval: false, autoApplicable: true, ...(target ? { target } : {}),
  });

  // Safety signals first — they apply even with little data.
  if (input.last7d.sdkErrorRate !== undefined && input.last7d.sdkErrorRate >= t.sdkErrorRatePct) {
    out.push(reduce('suspend_provider', `SDK error rate ${input.last7d.sdkErrorRate}% ≥ ${t.sdkErrorRatePct}%`, input.providerId));
  }
  const by7 = input.last7d.complaintsByPlacement ?? {};
  const by30 = input.last30d.complaintsByPlacement ?? {};
  for (const [placement, rate7] of Object.entries(by7)) {
    const rate30 = by30[placement] ?? 0;
    if (rate7 > 0 && (rate30 === 0 ? true : rate7 / rate30 >= t.complaintIncreaseRatio)) {
      out.push(reduce('disable_placement', `complaints for "${placement}" rose to ${rate7}/1k DAU (30d: ${rate30})`, placement));
    }
  }

  const enoughData =
    input.last7d.days >= t.minDays7 && input.last30d.days >= t.minDays30 && input.last30d.impressions >= t.minImpressions30;

  if (input.monthlyCost === 0) {
    out.push(reduce('disable_forced_ads', 'no operating cost to recover'));
    return out;
  }
  if (!enoughData) {
    out.push({ action: 'keep_safe_policy', reason: 'insufficient data — keeping the existing safe policy', direction: 'none', requiresApproval: false, autoApplicable: false });
    return out;
  }

  if (
    input.last7d.retentionRate !== undefined &&
    input.last30d.retentionRate !== undefined &&
    input.last30d.retentionRate - input.last7d.retentionRate >= t.retentionDropPts
  ) {
    out.push(reduce('reduce_forced_ad_frequency', `retention fell ${round(input.last30d.retentionRate - input.last7d.retentionRate, 1)} pts (7d vs 30d)`));
  }

  const r = computeCostRecovery(input);
  if (r.status === 'below_break_even') {
    out.push({
      action: 'review_cost_and_monetization',
      reason: `cost recovery ${r.ratio}% < 100% — review cost savings first; any ad increase needs approval`,
      direction: 'expand_review',
      requiresApproval: true,
      autoApplicable: false,
    });
  } else if (r.status === 'above_target') {
    if (!out.some((o) => o.action === 'reduce_forced_ad_frequency')) {
      out.push(reduce('reduce_forced_ad_frequency', `cost recovery ${r.ratio}% ≥ target ${r.targetRatio}%`));
    }
  } else if (out.length === 0) {
    out.push({ action: 'keep_current_policy', reason: `cost recovery ${r.ratio}% within 100–${r.targetRatio}%`, direction: 'none', requiresApproval: false, autoApplicable: false });
  }
  return out;
}

// ---------------------------------------------------------------------------
// BADS interop: brilliance cost-optimizer report (`.cost/reports/latest.json`)
// ---------------------------------------------------------------------------

export interface ExternalCost {
  monthlyCost: number;
  /** cost-optimizer's optimised monthly cost, when it computed one. */
  monthlyOptimized: number | null;
  /** Savings cost-optimizer found (monthlyCurrent − monthlyOptimized), when known. */
  monthlySavings: number | null;
  currency: string;
  basis: Basis;
  source: 'brilliance-cost-optimizer';
  sourceVersion: string;
  generatedAt: string | null;
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; reason: string };

/**
 * Read the monthly cost from a cost-optimizer report. Accepts only schemaVersion 1.x and
 * `tool.name === "brilliance-cost-optimizer"` — any other report is reported as unsupported.
 */
export function parseCostOptimizerReport(report: unknown): ParseResult<ExternalCost> {
  if (typeof report !== 'object' || report === null) return { ok: false, reason: 'report is not an object' };
  const r = report as Record<string, unknown>;
  const tool = r['tool'] as { name?: unknown; version?: unknown } | undefined;
  if (tool?.name !== 'brilliance-cost-optimizer') return { ok: false, reason: 'not a brilliance-cost-optimizer report' };
  if (typeof r['schemaVersion'] !== 'string' || !/^1\.\d+\.\d+$/.test(r['schemaVersion'])) {
    return { ok: false, reason: `unsupported schemaVersion ${JSON.stringify(r['schemaVersion'])}` };
  }
  const cost = r['cost'] as { currency?: unknown; basis?: unknown; monthlyCurrent?: unknown; monthlyOptimized?: unknown; monthlySavings?: unknown } | undefined;
  if (!cost || typeof cost.monthlyCurrent !== 'number') return { ok: false, reason: 'cost.monthlyCurrent is missing or null' };
  const basis = ['unknown', 'assumed', 'measured', 'fixture'].includes(String(cost.basis)) ? (cost.basis as Basis) : 'unknown';
  return {
    ok: true,
    value: {
      monthlyCost: cost.monthlyCurrent,
      monthlyOptimized: typeof cost.monthlyOptimized === 'number' ? cost.monthlyOptimized : null,
      monthlySavings: typeof cost.monthlySavings === 'number' ? cost.monthlySavings : null,
      currency: typeof cost.currency === 'string' ? cost.currency : 'USD',
      basis,
      source: 'brilliance-cost-optimizer',
      sourceVersion: String(tool.version ?? 'unknown'),
      generatedAt: typeof r['generatedAt'] === 'string' ? r['generatedAt'] : null,
    },
  };
}

export {
  bigQueryAdRevenueSql,
  parseAdMobNetworkReport,
  parseBigQueryRevenueRows,
  parseRevenueFile,
  summarizeRevenue,
  type FormatSummary,
  type RevenueDataset,
  type RevenueRow,
  type RevenueSource,
  type RevenueSummary,
} from './revenue.js';

export {
  APPPILOT_METRIC_KEYS,
  aiCostFromCostOptimizerSimulation,
  computeUnitEconomics,
  freeTierMaxUnits,
  parseAppPilotMetrics,
  type AiCostLine,
  type AppPilotMetricKey,
  type AppPilotMetrics,
  type ExternalAiCost,
  type FreeTierExposure,
  type FreeTierLimits,
  type TierEconomics,
  type TierUsageInput,
  type UnitEconomicsAction,
  type UnitEconomicsInput,
  type UnitEconomicsRecommendation,
  type UnitEconomicsResult,
} from './unit-economics.js';

export {
  parseRevenueCatEvents,
  summarizeTransactions,
  type CurrencyTotals,
  type Figure,
  type FigureBasis,
  type ParsedTransactions,
  type PurchaseTransaction,
  type TransactionSummary,
} from './transactions.js';

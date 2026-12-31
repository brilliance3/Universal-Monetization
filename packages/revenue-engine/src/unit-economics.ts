/**
 * Per-user unit economics for AI apps: what one user costs in AI calls versus what they bring in.
 * Pure functions only: no I/O, deterministic.
 *
 * The recommendations here only ever lower cost or ask for a review (smaller free quota, run
 * cost-optimizer, review a tier's price). They never propose more ads: ads exist to recover
 * operating cost, not to make up for an AI bill (see docs/advertising-policy.md).
 */

import { computeCostRecovery, type Basis, type ParseResult, type RecoveryStatus } from './index.js';

export interface TierUsageInput {
  id: string;
  /** Monthly active users on this tier. */
  users: number;
  /** Net monthly revenue attributed to this tier (after store fees). Ads are usually the free tier's. */
  monthlyNetRevenue: number;
  /** AI units this tier used in the month, when measured. */
  monthlyUnits?: number;
  /** AI cost of this tier, when measured directly. Wins over units × cost per unit. */
  monthlyAiCost?: number;
}

export interface FreeTierLimits {
  id: string;
  dailyQuota: number | null;
  monthlyQuota: number | null;
  /** Rewarded top-up units a free user can earn per day (unitsPerAd × maxPerDay; 0 when off). */
  topUpUnitsPerDay: number;
}

export interface UnitEconomicsInput {
  currency: string;
  monthlyActiveUsers: number;
  monthlyAdRevenue: number;
  monthlySubscriptionRevenue: number;
  /** Other net revenue (consumable purchases …). */
  monthlyOtherRevenue?: number;
  monthlyAiCost: number;
  /** Operating cost other than AI (hosting, database …). */
  monthlyOtherCost?: number;
  /** AI units used across all users in the month. Gives the cost per unit when `costPerUnit` is absent. */
  monthlyAiUnits?: number;
  costPerUnit?: number;
  tiers?: readonly TierUsageInput[];
  freeTier?: FreeTierLimits;
  /** Cost-recovery target in percent. Default 130. */
  targetRatio?: number;
  /** Share of revenue that AI cost may take before a review is suggested (0–1). Default 0.5. */
  aiCostShareThreshold?: number;
}

export interface TierEconomics {
  id: string;
  users: number;
  revenuePerUser: number | null;
  aiCostPerUser: number | null;
  marginPerUser: number | null;
  /** Total monthly margin for the tier; `null` when its AI cost is unknown. */
  monthlyMargin: number | null;
}

export interface FreeTierExposure {
  id: string;
  /** Most units one free user can use in a 30-day month, top-ups included; `null` when unbounded. */
  maxUnitsPerUser: number | null;
  /** That use priced at the cost per unit; `null` when unbounded or the unit cost is unknown. */
  worstCaseCostPerUser: number | null;
  revenuePerUser: number | null;
  /** Whether a free user's revenue covers their worst-case AI cost; `null` when not computable. */
  covered: boolean | null;
}

export type UnitEconomicsAction = 'bound_free_quota' | 'reduce_free_quota' | 'optimize_ai_cost' | 'review_tier_price';

export interface UnitEconomicsRecommendation {
  action: UnitEconomicsAction;
  target?: string;
  reason: string;
  requiresApproval: boolean;
}

export interface UnitEconomicsResult {
  currency: string;
  users: number;
  monthlyRevenue: number;
  monthlyCost: number;
  arpu: number | null;
  aiCostPerUser: number | null;
  costPerUser: number | null;
  marginPerUser: number | null;
  /** AI cost ÷ revenue (0–1+); `null` when there is no revenue. */
  aiCostShare: number | null;
  costPerUnit: number | null;
  recovery: { ratio: number | null; targetRatio: number; status: RecoveryStatus };
  tiers: TierEconomics[];
  freeTier: FreeTierExposure | null;
  recommendations: UnitEconomicsRecommendation[];
}

const DAYS_PER_MONTH = 30;

function round(n: number, digits = 4): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function per(total: number, users: number): number | null {
  return users > 0 ? round(total / users) : null;
}

function finiteNonNegative(...values: (number | undefined)[]): boolean {
  return values.every((v) => v === undefined || (Number.isFinite(v) && v >= 0));
}

/** Most units a free user can use in a month: the tighter of the two quotas, plus top-ups. */
export function freeTierMaxUnits(limits: FreeTierLimits): number | null {
  const caps = [limits.monthlyQuota, limits.dailyQuota === null ? null : limits.dailyQuota * DAYS_PER_MONTH].filter((c): c is number => c !== null);
  if (caps.length === 0) return null;
  return Math.min(...caps) + Math.max(0, limits.topUpUnitsPerDay) * DAYS_PER_MONTH;
}

export function computeUnitEconomics(input: UnitEconomicsInput): UnitEconomicsResult {
  const other = input.monthlyOtherRevenue ?? 0;
  const otherCost = input.monthlyOtherCost ?? 0;
  if (
    !finiteNonNegative(input.monthlyActiveUsers, input.monthlyAdRevenue, input.monthlySubscriptionRevenue, other, input.monthlyAiCost, otherCost, input.monthlyAiUnits, input.costPerUnit) ||
    !(input.tiers ?? []).every((t) => finiteNonNegative(t.users, t.monthlyNetRevenue, t.monthlyUnits, t.monthlyAiCost))
  ) {
    throw new RangeError('users, revenue, cost and units must be finite and >= 0');
  }
  const users = input.monthlyActiveUsers;
  const revenue = round(input.monthlyAdRevenue + input.monthlySubscriptionRevenue + other, 2);
  const cost = round(input.monthlyAiCost + otherCost, 2);
  const costPerUnit = input.costPerUnit !== undefined
    ? input.costPerUnit
    : input.monthlyAiUnits !== undefined && input.monthlyAiUnits > 0 ? round(input.monthlyAiCost / input.monthlyAiUnits, 6) : null;

  const arpu = per(revenue, users);
  const aiCostPerUser = per(input.monthlyAiCost, users);
  const costPerUser = per(cost, users);
  const aiCostShare = revenue > 0 ? round(input.monthlyAiCost / revenue) : null;
  const target = input.targetRatio ?? 130;
  const rec = computeCostRecovery({ monthlyNetRevenue: revenue, monthlyCost: cost, targetRatio: target });

  const tiers: TierEconomics[] = (input.tiers ?? []).map((t) => {
    const aiCost = t.monthlyAiCost ?? (t.monthlyUnits !== undefined && costPerUnit !== null ? t.monthlyUnits * costPerUnit : null);
    const margin = aiCost === null ? null : round(t.monthlyNetRevenue - aiCost, 2);
    return {
      id: t.id,
      users: t.users,
      revenuePerUser: per(t.monthlyNetRevenue, t.users),
      aiCostPerUser: aiCost === null ? null : per(aiCost, t.users),
      marginPerUser: margin === null ? null : per(margin, t.users),
      monthlyMargin: margin,
    };
  });

  let freeTier: FreeTierExposure | null = null;
  if (input.freeTier) {
    const maxUnits = freeTierMaxUnits(input.freeTier);
    const worst = maxUnits !== null && costPerUnit !== null ? round(maxUnits * costPerUnit) : null;
    const freeRow = tiers.find((t) => t.id === input.freeTier!.id);
    const revenuePerUser = freeRow?.revenuePerUser ?? null;
    freeTier = {
      id: input.freeTier.id,
      maxUnitsPerUser: maxUnits,
      worstCaseCostPerUser: worst,
      revenuePerUser,
      covered: worst !== null && revenuePerUser !== null ? revenuePerUser >= worst : null,
    };
  }

  const recommendations: UnitEconomicsRecommendation[] = [];
  if (freeTier && freeTier.maxUnitsPerUser === null) {
    recommendations.push({ action: 'bound_free_quota', target: freeTier.id, reason: 'The free tier has no daily or monthly quota, so one user can run up an unbounded AI bill.', requiresApproval: true });
  } else if (freeTier?.covered === false) {
    recommendations.push({
      action: 'reduce_free_quota',
      target: freeTier.id,
      reason: `A free user using the whole quota costs ${freeTier.worstCaseCostPerUser} ${input.currency}/month in AI but brings ${freeTier.revenuePerUser} ${input.currency}. Lower the free quota rather than adding ads.`,
      requiresApproval: true,
    });
  }
  const threshold = input.aiCostShareThreshold ?? 0.5;
  if ((aiCostShare !== null && aiCostShare > threshold) || (revenue === 0 && input.monthlyAiCost > 0)) {
    recommendations.push({
      action: 'optimize_ai_cost',
      reason: aiCostShare === null
        ? 'AI costs money and there is no revenue yet. Run cost-optimizer (bco) for model, cache and batching savings.'
        : `AI cost is ${Math.round(aiCostShare * 100)}% of revenue (threshold ${Math.round(threshold * 100)}%). Run cost-optimizer (bco) for model, cache and batching savings.`,
      requiresApproval: false,
    });
  }
  for (const t of tiers) {
    if (t.id === input.freeTier?.id || t.monthlyMargin === null || t.monthlyMargin >= 0) continue;
    recommendations.push({ action: 'review_tier_price', target: t.id, reason: `Tier "${t.id}" loses ${-t.monthlyMargin} ${input.currency}/month on AI alone. Review its price or quota.`, requiresApproval: true });
  }

  return {
    currency: input.currency,
    users,
    monthlyRevenue: revenue,
    monthlyCost: cost,
    arpu,
    aiCostPerUser,
    costPerUser,
    marginPerUser: arpu === null || costPerUser === null ? null : round(arpu - costPerUser),
    aiCostShare,
    costPerUnit,
    recovery: { ratio: rec.ratio, targetRatio: rec.targetRatio, status: rec.status },
    tiers,
    freeTier,
    recommendations,
  };
}

// ---------------------------------------------------------------------------
// BADS interop: AppPilot admin metrics (`GET /admin/v1/metrics`)
// ---------------------------------------------------------------------------

export const APPPILOT_METRIC_KEYS = [
  'totalUsers', 'dau', 'wau', 'mau', 'newUsers', 'reportsReceived', 'reportsOpen', 'errors', 'aiCalls', 'estimatedCostUsd', 'revenueUsd',
] as const;
export type AppPilotMetricKey = (typeof APPPILOT_METRIC_KEYS)[number];

export interface AppPilotMetrics {
  appId: string | null;
  asOf: string;
  /** `null` = AppPilot did not collect it (never zero). */
  values: Record<AppPilotMetricKey, number | null>;
  source: 'apppilot';
}

/** Read an AppPilot `MetricsResult`. Every metric key must be present as a number or `null`. */
export function parseAppPilotMetrics(json: unknown): ParseResult<AppPilotMetrics> {
  if (typeof json !== 'object' || json === null) return { ok: false, reason: 'metrics file is not an object' };
  const snapshot = (json as { snapshot?: unknown }).snapshot;
  if (typeof snapshot !== 'object' || snapshot === null) return { ok: false, reason: 'not an AppPilot MetricsResult (snapshot missing)' };
  const s = snapshot as { appId?: unknown; asOf?: unknown; values?: unknown };
  if (typeof s.asOf !== 'string' || s.asOf.length === 0) return { ok: false, reason: 'snapshot.asOf is missing' };
  if (typeof s.values !== 'object' || s.values === null) return { ok: false, reason: 'snapshot.values is missing' };
  const raw = s.values as Record<string, unknown>;
  const values = {} as Record<AppPilotMetricKey, number | null>;
  for (const key of APPPILOT_METRIC_KEYS) {
    const v = raw[key];
    if (v === null) values[key] = null;
    else if (typeof v === 'number' && Number.isFinite(v) && v >= 0) values[key] = v;
    else return { ok: false, reason: `snapshot.values.${key} must be a non-negative number or null` };
  }
  const appId = typeof s.appId === 'string' ? s.appId : typeof (json as { appId?: unknown }).appId === 'string' ? (json as { appId: string }).appId : null;
  return { ok: true, value: { appId, asOf: s.asOf, values, source: 'apppilot' } };
}

// ---------------------------------------------------------------------------
// BADS interop: AI lines of a cost-optimizer simulation
// ---------------------------------------------------------------------------

export interface AiCostLine {
  label: string;
  priceRef: string;
  cost: number;
}

export interface ExternalAiCost {
  monthlyAiCost: number;
  currency: string;
  basis: Basis;
  dau: number;
  lines: AiCostLine[];
  sourceVersion: string;
}

const AI_REF_RE = /\/(input|output)-token$/;
const AI_LABEL_RE = /\((input|output) tokens\)$/;

/**
 * Sum the AI lines (tokens, speech, images, video, …) of a cost-optimizer report's simulation for
 * the scenario whose DAU matches. Reports keep it in `cost.simulation`; a top-level `simulation` is
 * read only when that is absent. The headline `cost.monthlyCurrent` is for the first scenario only, so the DAU must be
 * named to get a figure that can be divided by real users.
 */
export function aiCostFromCostOptimizerSimulation(report: unknown, dau: number): ParseResult<ExternalAiCost> {
  if (typeof report !== 'object' || report === null) return { ok: false, reason: 'report is not an object' };
  const r = report as Record<string, unknown>;
  const tool = r['tool'] as { name?: unknown; version?: unknown } | undefined;
  if (tool?.name !== 'brilliance-cost-optimizer') return { ok: false, reason: 'not a brilliance-cost-optimizer report' };
  if (typeof r['schemaVersion'] !== 'string' || !/^1\.\d+\.\d+$/.test(r['schemaVersion'])) {
    return { ok: false, reason: `unsupported schemaVersion ${JSON.stringify(r['schemaVersion'])}` };
  }
  const sim = ((r['cost'] as Record<string, unknown> | null | undefined)?.['simulation'] ?? r['simulation']) as Record<string, unknown> | null | undefined;
  if (typeof sim !== 'object' || sim === null) return { ok: false, reason: 'the report has no simulation (run bco check with .cost/usage.json)' };
  if (sim['isFixturePricing'] === true || sim['basis'] === 'fixture') return { ok: false, reason: 'the simulation uses fixture prices, not real ones' };
  const basis: Basis = sim['basis'] === 'measured' ? 'measured' : sim['basis'] === 'assumed' ? 'assumed' : 'unknown';
  if (basis === 'unknown') return { ok: false, reason: 'the simulation basis is unknown' };
  // bco sets this for measured usage only. A bill known to be partial would understate the cost.
  const coverage = sim['usageCoverage'] as { complete?: unknown; missing?: unknown } | null | undefined;
  if (coverage && coverage.complete !== true) {
    const missingParts = Array.isArray(coverage.missing) ? coverage.missing.filter((m) => typeof m === 'string') : [];
    return { ok: false, reason: `the measured usage is incomplete: ${missingParts.join('; ') || 'not stated what is missing'}` };
  }
  const scenarios = Array.isArray(sim['scenarios']) ? (sim['scenarios'] as unknown[]) : [];
  const scenario = scenarios.find((s) => (s as { dau?: unknown } | null)?.dau === dau) as { levels?: Record<string, unknown> } | undefined;
  if (!scenario) {
    const have = scenarios.map((s) => (s as { dau?: unknown } | null)?.dau).filter((d) => typeof d === 'number');
    return { ok: false, reason: `no scenario for DAU ${dau} (have: ${have.join(', ') || 'none'})` };
  }
  const current = (scenario.levels?.['base'] as { current?: { lines?: unknown } } | undefined)?.current;
  const rawLines = Array.isArray(current?.lines) ? (current!.lines as unknown[]) : null;
  if (!rawLines) return { ok: false, reason: 'the scenario has no base-level line items' };
  const lines: AiCostLine[] = [];
  for (const raw of rawLines) {
    const l = raw as { label?: unknown; category?: unknown; priceRef?: unknown; cost?: unknown; status?: unknown } | null;
    if (!l || typeof l.label !== 'string') continue;
    const ref = typeof l.priceRef === 'string' ? l.priceRef : '';
    // Older reports have no category: only token lines can be recognised there.
    if (typeof l.category === 'string' ? l.category !== 'ai' : !AI_REF_RE.test(ref) && !AI_LABEL_RE.test(l.label)) continue;
    if (typeof l.cost !== 'number' || l.status === 'unknown-price') return { ok: false, reason: `AI line "${l.label}" has no known price` };
    lines.push({ label: l.label, priceRef: ref, cost: l.cost });
  }
  if (lines.length === 0) return { ok: false, reason: 'the scenario has no AI lines' };
  return {
    ok: true,
    value: {
      monthlyAiCost: round(lines.reduce((a, l) => a + l.cost, 0), 2),
      currency: typeof sim['currency'] === 'string' ? sim['currency'] : 'USD',
      basis,
      dau,
      lines,
      sourceVersion: String(tool.version ?? 'unknown'),
    },
  };
}

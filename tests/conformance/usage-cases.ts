import type { AiUsageConfig } from '@brilliance/monetization-config-schema';
import {
  consumeAiUsage,
  emptyAiUsageState,
  evaluateAiUsage,
  grantAiUnits,
  resolveAiTier,
  type AiGrant,
  type AiGrantOutcome,
  type AiUsageDecision,
  type AiUsageState,
} from '@brilliance/monetization-usage-engine';

/**
 * AI usage conformance vectors: each scenario threads one AiUsageState through the pure
 * usage-engine functions. Ports must return the same decisions, outcomes and states.
 */
export const USAGE_CONFORMANCE_VERSION = 1;
export const START_MS = Date.UTC(2026, 0, 31, 12);

export type UsageStep =
  | { op: 'advance'; ms: number }
  | { op: 'setClock'; ms: number }
  | { op: 'consent'; granted: boolean | null }
  | { op: 'tier'; products: string[]; expected?: string }
  | { op: 'evaluate'; products: string[]; units?: number; expected?: AiUsageDecision }
  | { op: 'consume'; products: string[]; units: number; expectedState?: AiUsageState }
  | { op: 'grant'; grant: AiGrant; expected?: AiGrantOutcome; expectedState?: AiUsageState };

export interface UsageScenario {
  id: string;
  ai: AiUsageConfig;
  dayOffsetMinutes: number;
  steps: UsageStep[];
}

const MIN = 60_000;
const H = 60 * MIN;
const DAY = 24 * H;

const BASE: AiUsageConfig = {
  enabled: true,
  unitLabel: 'request',
  freeTier: 'free',
  tiers: [
    { id: 'free', dailyQuota: 5, monthlyQuota: 40 },
    { id: 'plus', entitlement: 'ai_plus', dailyQuota: 50, monthlyQuota: 500 },
    { id: 'pro', entitlement: 'ai_pro', dailyQuota: null, monthlyQuota: 3000 },
  ],
  rewardedTopUp: { enabled: true, unitsPerAd: 2, maxPerDay: 2 },
  dataSharingConsentRequired: true,
};
const ai = (o: Partial<AiUsageConfig> = {}): AiUsageConfig => ({ ...BASE, ...o });
const ev = (products: string[] = [], units?: number): UsageStep => (units === undefined ? { op: 'evaluate', products } : { op: 'evaluate', products, units });
const use = (units: number, products: string[] = []): UsageStep => ({ op: 'consume', products, units });
const reward = (ref: string): UsageStep => ({ op: 'grant', grant: { kind: 'rewarded_top_up', ref } });
const buy = (ref: string, units?: number): UsageStep => ({ op: 'grant', grant: units === undefined ? { kind: 'purchase', ref } : { kind: 'purchase', ref, units } });
const adv = (ms: number): UsageStep => ({ op: 'advance', ms });
const yes: UsageStep = { op: 'consent', granted: true };

function scenarios(): UsageScenario[] {
  return [
    { id: 'consent/required', ai: ai(), dayOffsetMinutes: 0, steps: [
      ev(), { op: 'consent', granted: false }, ev(), yes, ev(), { op: 'consent', granted: null }, ev(),
    ] },
    { id: 'consent/not-required', ai: ai({ dataSharingConsentRequired: false }), dayOffsetMinutes: 0, steps: [ev(), use(1), ev()] },
    { id: 'disabled', ai: ai({ enabled: false }), dayOffsetMinutes: 0, steps: [yes, ev(), reward('r1'), buy('p1', 3), ev()] },
    { id: 'free/daily-quota-and-offers', ai: ai(), dayOffsetMinutes: 0, steps: [
      yes, ev(), use(3), ev(), use(2), ev(), ev([], 3), adv(DAY), ev(),
    ] },
    { id: 'free/monthly-quota', ai: ai({ tiers: [{ id: 'free', dailyQuota: 5, monthlyQuota: 8 }, BASE.tiers[1]!] }), dayOffsetMinutes: 0, steps: [
      yes, use(5), adv(DAY), ev(), use(3), ev(), adv(DAY), ev(), adv(30 * DAY), ev(),
    ] },
    { id: 'tiers/resolution', ai: ai(), dayOffsetMinutes: 0, steps: [
      { op: 'tier', products: [] }, { op: 'tier', products: ['unknown'] }, { op: 'tier', products: ['ai_plus'] },
      { op: 'tier', products: ['ai_plus', 'ai_pro'] }, { op: 'tier', products: ['ai_pro', 'ai_plus'] },
      { op: 'tier', products: ['free'] },
    ] },
    { id: 'tiers/paid-quota-no-ads', ai: ai({ tiers: [BASE.tiers[0]!, { id: 'plus', entitlement: 'ai_plus', dailyQuota: 6, monthlyQuota: 100 }, BASE.tiers[2]!] }), dayOffsetMinutes: 0, steps: [
      yes, use(6, ['ai_plus']), { op: 'tier', products: ['ai_plus'] }, ev(['ai_plus']), ev(['ai_pro']), use(500, ['ai_pro']), ev(['ai_pro']),
    ] },
    { id: 'tiers/unlimited', ai: ai({ tiers: [{ id: 'free', dailyQuota: 1, monthlyQuota: null }, { id: 'max', entitlement: 'ai_max', dailyQuota: null, monthlyQuota: null }] }), dayOffsetMinutes: 0, steps: [
      yes, ev(['ai_max'], 1000), use(1000, ['ai_max']), ev(['ai_max']), use(1), ev(), ev([], 2),
    ] },
    { id: 'tiers/free-not-first', ai: ai({ freeTier: 'basic', tiers: [{ id: 'plus', entitlement: 'ai_plus', dailyQuota: 9, monthlyQuota: 90 }, { id: 'basic', dailyQuota: 1, monthlyQuota: 10 }] }), dayOffsetMinutes: 0, steps: [
      { op: 'tier', products: [] }, { op: 'tier', products: ['ai_plus'] }, yes, use(1), ev(),
    ] },
    { id: 'top-up/grant-once-and-limit', ai: ai(), dayOffsetMinutes: 0, steps: [
      yes, use(5), ev(), reward('tx-1'), reward('tx-1'), ev(), reward('tx-2'), reward('tx-3'), ev(), use(3), ev(), use(1), ev(),
    ] },
    { id: 'top-up/bonus-ends-with-the-day', ai: ai(), dayOffsetMinutes: 0, steps: [
      yes, reward('a'), reward('b'), ev(), adv(DAY), ev(), reward('c'), ev(),
    ] },
    { id: 'top-up/offer-needs-enough-units', ai: ai(), dayOffsetMinutes: 0, steps: [yes, use(4), ev([], 3), ev([], 4)] },
    { id: 'top-up/disabled', ai: ai({ rewardedTopUp: { enabled: false, unitsPerAd: 2, maxPerDay: 2 } }), dayOffsetMinutes: 0, steps: [yes, use(5), ev(), reward('x')] },
    { id: 'top-up/zero-per-day', ai: ai({ rewardedTopUp: { enabled: true, unitsPerAd: 2, maxPerDay: 0 } }), dayOffsetMinutes: 0, steps: [yes, use(5), ev(), reward('x')] },
    { id: 'purchase/credits-never-expire', ai: ai(), dayOffsetMinutes: 0, steps: [
      yes, buy('p-1', 4), buy('p-1', 4), buy('p-2', 0), buy('p-3', 1.5), buy('p-4', -1), buy('p-5'), buy('', 3),
      use(5), ev(), use(2), adv(40 * DAY), ev(), use(7), ev(),
    ] },
    { id: 'purchase/spend-order', ai: ai(), dayOffsetMinutes: 0, steps: [
      yes, buy('p', 10), reward('r'), use(4), use(4), use(3), ev(), adv(DAY), use(6), ev(),
    ] },
    { id: 'consume/overspend-is-counted', ai: ai(), dayOffsetMinutes: 0, steps: [yes, use(9), ev(), use(0), use(2.7), ev()] },
    { id: 'evaluate/units', ai: ai(), dayOffsetMinutes: 0, steps: [yes, ev([], 0), ev([], 2.9), ev([], 5), ev([], 6), ev([], -3)] },
    { id: 'clock/rollback-keeps-the-day', ai: ai(), dayOffsetMinutes: 0, steps: [
      yes, use(5), adv(DAY), use(1), { op: 'setClock', ms: 0 }, ev(), use(1), ev(),
    ] },
    { id: 'clock/day-offset-seoul', ai: ai(), dayOffsetMinutes: 540, steps: [
      yes, use(5), ev(), adv(2 * H), ev(), adv(2 * H), ev(), adv(DAY), ev(),
    ] },
    { id: 'clock/negative-offset-month-boundary', ai: ai({ tiers: [{ id: 'free', dailyQuota: 10, monthlyQuota: 10 }] }), dayOffsetMinutes: -300, steps: [
      yes, use(10), ev(), adv(16 * H), ev(), adv(DAY), ev(),
    ] },
    { id: 'refs/keeps-the-last-200', ai: ai(), dayOffsetMinutes: 0, steps: [
      ...Array.from({ length: 202 }, (_, i) => buy(`p${i}`, 1)), buy('p0', 1), buy('p201', 1),
    ] },
  ];
}

function run(s: UsageScenario): UsageScenario {
  let now = START_MS;
  const t = () => ({ now, dayOffsetMinutes: s.dayOffsetMinutes });
  let state: AiUsageState = emptyAiUsageState(t());
  const snap = (x: AiUsageState): AiUsageState => JSON.parse(JSON.stringify(x)) as AiUsageState;
  const steps: UsageStep[] = [];
  for (const step of s.steps) {
    switch (step.op) {
      case 'advance': now += step.ms; steps.push(step); break;
      case 'setClock': now = START_MS + step.ms; steps.push(step); break;
      case 'consent': state = { ...state, dataSharingConsent: step.granted }; steps.push(step); break;
      case 'tier': steps.push({ ...step, expected: resolveAiTier(s.ai, step.products).id }); break;
      case 'evaluate': steps.push({ ...step, expected: evaluateAiUsage({ ai: s.ai, state, products: step.products, ...(step.units === undefined ? {} : { units: step.units }), ...t() }) }); break;
      case 'consume':
        state = consumeAiUsage(state, resolveAiTier(s.ai, step.products), step.units, t());
        steps.push({ ...step, expectedState: snap(state) });
        break;
      case 'grant': {
        const r = grantAiUnits(state, s.ai, step.grant, t());
        state = r.state;
        steps.push({ ...step, expected: r.outcome, expectedState: snap(state) });
        break;
      }
    }
  }
  return { ...s, steps };
}

export function buildUsageVectors() {
  const list = scenarios().map(run);
  if (new Set(list.map((s) => s.id)).size !== list.length) throw new Error('duplicate scenario id');
  return {
    $schema: './usage-vectors.schema.json',
    version: USAGE_CONFORMANCE_VERSION,
    description:
      'AI usage-engine conformance vectors generated from the TypeScript reference (pnpm conformance:sync). ' +
      'Each scenario starts from emptyAiUsageState at startMs with its dayOffsetMinutes. advance/setClock move the clock (setClock is relative to startMs and may go backwards). ' +
      'consent sets dataSharingConsent. tier → resolveAiTier(ai, products).id. evaluate → evaluateAiUsage (the state is not changed). ' +
      'consume → consumeAiUsage(state, resolveAiTier(ai, products), units). grant → grantAiUnits; expected is the outcome. ' +
      'After consume and grant the state must equal expectedState.',
    startMs: START_MS,
    scenarios: list,
  };
}

export function serializeUsageVectors(): string {
  return `${JSON.stringify(buildUsageVectors(), null, 2)}\n`;
}

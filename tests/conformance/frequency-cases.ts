import type { AdFormat, FrequencyConfig } from '@brilliance/monetization-config-schema';
import { FrequencyController, type FrequencyCheck } from '@brilliance/monetization-frequency-controller';
import { createMemoryStorage } from '@brilliance/monetization-adapter-storage';

/**
 * Frequency-controller conformance vectors: a scenario is a sequence of steps run against one
 * device's storage; every `check` / `checkNewUser` step records the TypeScript engine's answer.
 * A port is conformant when replaying the steps gives the same `expected` (without `reason`).
 */
export const FREQUENCY_CONFORMANCE_VERSION = 1;
export const START_MS = Date.UTC(2026, 0, 1);

export type FrequencyStep =
  | { op: 'advance'; ms: number }
  | { op: 'setClock'; ms: number }
  | { op: 'impression'; format: AdFormat }
  | { op: 'sessionCompleted' }
  | { op: 'usage'; ms: number }
  | { op: 'restart' }
  | { op: 'check'; format: AdFormat; expected?: Omit<FrequencyCheck, 'reason'> }
  | { op: 'checkNewUser'; expected?: Omit<FrequencyCheck, 'reason'> };

export interface FrequencyScenario {
  id: string;
  frequency: FrequencyConfig;
  steps: FrequencyStep[];
}

const BASE: FrequencyConfig = {
  minimumCompletedSessions: 3,
  minimumUsageSeconds: 600,
  interstitialCooldownSeconds: 600,
  maxInterstitialPerDay: 3,
  maxInterstitialPerSession: 2,
  maxRewardedPerDay: 5,
  rewardedCooldownSeconds: 0,
};
const S = 1000;
const MIN = 60 * S;
const H = 60 * MIN;
const cfg = (o: Partial<FrequencyConfig> = {}): FrequencyConfig => ({ ...BASE, ...o });
const check = (format: AdFormat): FrequencyStep => ({ op: 'check', format });
const adv = (ms: number): FrequencyStep => ({ op: 'advance', ms });
const imp = (format: AdFormat): FrequencyStep => ({ op: 'impression', format });

function scenarios(): FrequencyScenario[] {
  return [
    { id: 'new-user/thresholds', frequency: cfg(), steps: [
      { op: 'checkNewUser' },
      { op: 'sessionCompleted' }, { op: 'sessionCompleted' }, { op: 'usage', ms: 700 * S }, { op: 'checkNewUser' },
      { op: 'sessionCompleted' }, { op: 'checkNewUser' },
      { op: 'restart' }, { op: 'checkNewUser' },
    ] },
    { id: 'new-user/usage-below-threshold', frequency: cfg(), steps: [
      { op: 'sessionCompleted' }, { op: 'sessionCompleted' }, { op: 'sessionCompleted' }, { op: 'usage', ms: 599_999 }, { op: 'checkNewUser' },
      { op: 'usage', ms: 1 }, { op: 'checkNewUser' }, { op: 'usage', ms: 0 }, { op: 'usage', ms: -5 * S }, { op: 'checkNewUser' },
    ] },
    { id: 'new-user/disabled', frequency: cfg({ minimumCompletedSessions: 0, minimumUsageSeconds: 0 }), steps: [{ op: 'checkNewUser' }] },
    { id: 'interstitial/cooldown', frequency: cfg(), steps: [
      check('interstitial'), imp('interstitial'), check('interstitial'), adv(599 * S), check('interstitial'), adv(1 * S), check('interstitial'),
    ] },
    { id: 'interstitial/no-cooldown', frequency: cfg({ interstitialCooldownSeconds: 0 }), steps: [imp('interstitial'), check('interstitial')] },
    { id: 'interstitial/shared-forced-budget', frequency: cfg(), steps: [
      imp('app_open'), check('interstitial'), check('rewarded_interstitial'), check('app_open'), check('rewarded'),
    ] },
    { id: 'interstitial/session-cap-resets-on-restart', frequency: cfg({ interstitialCooldownSeconds: 0, maxInterstitialPerDay: 10 }), steps: [
      imp('interstitial'), imp('rewarded_interstitial'), check('interstitial'), { op: 'restart' }, check('interstitial'),
    ] },
    { id: 'interstitial/daily-cap-rolling-24h', frequency: cfg({ interstitialCooldownSeconds: 0, maxInterstitialPerSession: 10 }), steps: [
      imp('interstitial'), adv(2 * H), imp('interstitial'), adv(2 * H), imp('app_open'), check('interstitial'),
      adv(20 * H - 1), check('interstitial'), adv(1), check('interstitial'),
    ] },
    { id: 'interstitial/daily-cap-zero', frequency: cfg({ maxInterstitialPerDay: 0, maxInterstitialPerSession: 0 }), steps: [check('interstitial')] },
    { id: 'interstitial/cooldown-survives-restart', frequency: cfg(), steps: [imp('interstitial'), adv(5 * MIN), { op: 'restart' }, check('interstitial')] },
    { id: 'rewarded/daily-cap', frequency: cfg({ maxRewardedPerDay: 2 }), steps: [
      imp('rewarded'), check('rewarded'), imp('rewarded'), check('rewarded'), check('interstitial'), adv(24 * H), check('rewarded'),
    ] },
    { id: 'rewarded/cooldown', frequency: cfg({ rewardedCooldownSeconds: 30 }), steps: [imp('rewarded'), adv(29 * S), check('rewarded'), adv(1 * S), check('rewarded')] },
    { id: 'rewarded/no-session-cap', frequency: cfg({ maxRewardedPerDay: 50 }), steps: [imp('rewarded'), imp('rewarded'), imp('rewarded'), imp('rewarded'), check('rewarded')] },
    { id: 'placements-only-formats', frequency: cfg({ maxInterstitialPerDay: 0, maxRewardedPerDay: 0 }), steps: [
      imp('banner'), imp('native'), imp('house_ad'), check('banner'), check('native'), check('house_ad'), check('interstitial'),
    ] },
    { id: 'clock/rollback-does-not-skip-cooldown', frequency: cfg(), steps: [
      adv(1 * H), imp('interstitial'), { op: 'setClock', ms: 0 }, check('interstitial'), { op: 'restart' }, check('interstitial'),
      { op: 'setClock', ms: 1 * H + 10 * MIN }, check('interstitial'),
    ] },
    { id: 'clock/rollback-does-not-reset-daily', frequency: cfg({ interstitialCooldownSeconds: 0, maxInterstitialPerDay: 1 }), steps: [
      adv(30 * H), imp('interstitial'), { op: 'setClock', ms: 0 }, check('interstitial'),
    ] },
    { id: 'history/older-than-two-days-pruned', frequency: cfg({ interstitialCooldownSeconds: 0, maxInterstitialPerDay: 1 }), steps: [
      imp('interstitial'), adv(49 * H), imp('rewarded'), check('interstitial'),
    ] },
  ];
}

function strip(c: FrequencyCheck): Omit<FrequencyCheck, 'reason'> {
  const out: Omit<FrequencyCheck, 'reason'> = { ok: c.ok };
  if (c.code !== undefined) out.code = c.code;
  if (c.retryAfterMs !== undefined) out.retryAfterMs = c.retryAfterMs;
  return out;
}

async function run(s: FrequencyScenario): Promise<FrequencyScenario> {
  const storage = createMemoryStorage();
  let t = START_MS;
  const clock = { now: () => t };
  let session = 0;
  const open = async () => {
    const c = new FrequencyController({ storage, storageKey: 'freq', clock, sessionId: `s${++session}` });
    await c.load();
    return c;
  };
  let fc = await open();
  const steps: FrequencyStep[] = [];
  for (const step of s.steps) {
    switch (step.op) {
      case 'advance': t += step.ms; steps.push(step); break;
      case 'setClock': t = START_MS + step.ms; steps.push(step); break;
      case 'impression': fc.recordImpression(step.format); steps.push(step); break;
      case 'sessionCompleted': fc.recordSessionCompleted(); steps.push(step); break;
      case 'usage': fc.addUsageMs(step.ms); steps.push(step); break;
      case 'restart': await fc.flush(); fc = await open(); steps.push(step); break;
      case 'check': steps.push({ ...step, expected: strip(fc.check(step.format, s.frequency)) }); break;
      case 'checkNewUser': steps.push({ ...step, expected: strip(fc.checkNewUser(s.frequency)) }); break;
    }
  }
  return { ...s, steps };
}

export async function buildFrequencyVectors() {
  const list = await Promise.all(scenarios().map(run));
  if (new Set(list.map((s) => s.id)).size !== list.length) throw new Error('duplicate scenario id');
  return {
    $schema: './frequency-vectors.schema.json',
    version: FREQUENCY_CONFORMANCE_VERSION,
    description:
      'Frequency-controller conformance vectors generated from the TypeScript reference (pnpm conformance:sync). ' +
      `Each scenario starts a fresh device at startMs with empty storage. advance/setClock move the device clock (setClock is relative to startMs and may go backwards); ` +
      'restart persists state and starts a new app session on the same storage. Each check/checkNewUser must return expected (reason is not compared).',
    startMs: START_MS,
    scenarios: list,
  };
}

export async function serializeFrequencyVectors(): Promise<string> {
  return JSON.stringify(await buildFrequencyVectors(), null, 2) + '\n';
}

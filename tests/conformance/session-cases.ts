import type { AdFormat, AdRequestOptions, AgeSignal, AppContext, ConsentState, MonetizationConfig, MonetizationConfigInput, PresetId } from '@brilliance/monetization-config-schema';
import { createManualClock, createMemoryStorage, createMockProvider, createMonetization, type MockOutcome } from '@brilliance/monetization';

/**
 * Session conformance vectors: the core's ad flow (initialise, policy check, provider lifecycle,
 * show, impression counting, reward settlement, circuit breaker) driven step by step against the
 * mock provider. Ports of the core replay the steps with their own mock provider and must give the
 * same `expected` for every observing step. Not covered: remote config, banners, house ads, SSV,
 * persisted entitlements and reward ledgers.
 */
/** 2: adds the `preload` step and `preload` provider calls. */
export const SESSION_CONFORMANCE_VERSION = 2;
export const SESSION_START_MS = Date.UTC(2026, 0, 1);

export interface ProviderCallRecord {
  method: 'initialize' | 'preload' | 'show' | 'destroy';
  format?: AdFormat;
  /** initialize: the provider config's request options; preload and show: the request's options. */
  options?: AdRequestOptions;
  testMode?: boolean;
}

export type SessionStep =
  | { op: 'advance'; ms: number }
  | { op: 'context'; context: AppContext }
  | { op: 'consent'; consent: ConsentState }
  | { op: 'age'; age: AgeSignal }
  | { op: 'online'; online: boolean }
  | { op: 'adsRemoved'; value: boolean }
  | { op: 'runtimeEnabled'; value: boolean }
  | { op: 'sessionCompleted' }
  | { op: 'ready'; format: AdFormat; ready: boolean }
  | { op: 'enqueue'; format: AdFormat; outcomes: Exclude<MockOutcome, 'hang'>[] }
  | { op: 'initialize'; expected?: { adsActive: boolean; providerStatus: string } }
  | { op: 'check'; format: AdFormat; expected?: DecisionExpect }
  | { op: 'canShow'; format: AdFormat; expected?: DecisionExpect }
  | { op: 'preload'; format: AdFormat; expected?: boolean }
  | { op: 'show'; format: AdFormat; expected?: ShowExpect }
  | { op: 'showRewarded'; competitive?: boolean; expected?: RewardedExpect }
  | { op: 'calls'; expected?: ProviderCallRecord[] }
  | { op: 'dispose' };

export interface DecisionExpect { allowed: boolean; code: string; retryAfterMs?: number }
export interface ShowExpect { status: string; code: string }
export interface RewardedExpect extends ShowExpect { rewardOutcome: string; rewardGranted: boolean }

export interface SessionScenario {
  id: string;
  /** Effective (resolved) configuration. */
  config: MonetizationConfig;
  /** null: no explicit consent (the policy default applies: consentRequired → unknown). */
  initialConsent: ConsentState | null;
  age: AgeSignal;
  online: boolean;
  testMode: boolean;
  provider: { formats: AdFormat[] | null; failInitialize: boolean };
  steps: SessionStep[];
}

interface ScenarioSource {
  id: string;
  preset: PresetId;
  config?: MonetizationConfigInput;
  initialConsent?: ConsentState | null;
  age?: AgeSignal;
  online?: boolean;
  testMode?: boolean;
  provider?: { formats?: AdFormat[]; failInitialize?: boolean };
  steps: SessionStep[];
}

const OBTAINED: ConsentState = { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false };
const PERSONALIZED: ConsentState = { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: true };
const REQUIRED: ConsentState = { status: 'required', canRequestAds: false, personalizedAdsAllowed: false };
const MIN = 60_000;
const INTERSTITIALS: MonetizationConfigInput = { mode: 'balanced', formats: { interstitial: true }, placements: { interstitial: ['game_completed', 'level_completed'] } };

const init: SessionStep = { op: 'initialize' };
const calls: SessionStep = { op: 'calls' };
const ctx = (context: AppContext): SessionStep => ({ op: 'context', context });
const check = (format: AdFormat): SessionStep => ({ op: 'check', format });
const canShow = (format: AdFormat): SessionStep => ({ op: 'canShow', format });
const show = (format: AdFormat): SessionStep => ({ op: 'show', format });
const preload = (format: AdFormat): SessionStep => ({ op: 'preload', format });
const rewarded: SessionStep = { op: 'showRewarded' };
const enqueue = (format: AdFormat, ...outcomes: Exclude<MockOutcome, 'hang'>[]): SessionStep => ({ op: 'enqueue', format, outcomes });
/** Foreground usage is credited at most 60 s per observation, so earn it minute by minute. */
const useFor = (minutes: number): SessionStep[] => Array.from({ length: minutes }, () => [{ op: 'advance', ms: MIN } as SessionStep, check('interstitial')]).flat();

function sources(): ScenarioSource[] {
  return [
    { id: 'rewarded/completed-grants-once', preset: 'casual-game', steps: [
      init, calls, ctx('home'), check('rewarded'), canShow('rewarded'), rewarded, calls, { op: 'advance', ms: MIN }, rewarded, calls,
    ] },
    { id: 'rewarded/dismissed-failed-no-fill-throw', preset: 'casual-game', steps: [
      init, ctx('home'), enqueue('rewarded', 'dismissed', 'failed', 'no_fill', 'throw'), rewarded, rewarded, rewarded, rewarded, calls,
    ] },
    { id: 'rewarded/competitive-reward-refused', preset: 'casual-game', steps: [init, ctx('home'), { op: 'showRewarded', competitive: true }, calls] },
    { id: 'rewarded/daily-limit', preset: 'ai-service', steps: [
      init, ctx('home'), rewarded, canShow('rewarded'), { op: 'advance', ms: MIN }, rewarded, { op: 'advance', ms: MIN }, rewarded, { op: 'advance', ms: MIN }, canShow('rewarded'), rewarded, calls,
    ] },
    { id: 'rewarded/cooldown', preset: 'ai-service', steps: [init, ctx('home'), rewarded, check('rewarded'), { op: 'advance', ms: 59_000 }, check('rewarded'), { op: 'advance', ms: 1000 }, check('rewarded')] },
    { id: 'context/unsafe-contexts-block-without-provider-calls', preset: 'casual-game', steps: [
      init, calls, ctx('gameplay'), canShow('rewarded'), rewarded, ctx('multiplayer_active'), canShow('rewarded'), ctx('payment_active'), canShow('rewarded'), ctx('background'), canShow('rewarded'), ctx('authentication'), rewarded, calls,
      ctx('home'), canShow('rewarded'),
    ] },
    { id: 'consent/default-unknown-defers-provider', preset: 'casual-game', initialConsent: null, steps: [
      { op: 'initialize' }, calls, ctx('home'), check('rewarded'), canShow('rewarded'), rewarded, calls,
      { op: 'consent', consent: OBTAINED }, check('rewarded'), canShow('rewarded'), calls, rewarded, calls,
    ] },
    { id: 'consent/required-then-withdrawn', preset: 'casual-game', initialConsent: REQUIRED, steps: [
      init, calls, ctx('home'), canShow('rewarded'), { op: 'consent', consent: PERSONALIZED }, rewarded, calls, { op: 'consent', consent: REQUIRED }, canShow('rewarded'), rewarded, calls,
    ] },
    { id: 'privacy/personalized-and-under-age-request-options', preset: 'casual-game', config: { privacy: { personalizedAdsDefault: true } }, initialConsent: PERSONALIZED, steps: [
      init, ctx('home'), rewarded, calls, { op: 'age', age: 'under_age_of_consent' }, rewarded, calls, { op: 'age', age: 'unknown' }, rewarded, calls,
    ] },
    { id: 'privacy/child-blocks-and-never-initializes', preset: 'casual-game', age: 'child', steps: [init, calls, ctx('home'), check('rewarded'), canShow('rewarded'), rewarded, calls] },
    { id: 'privacy/child-directed-preset', preset: 'child-safe', steps: [init, calls, ctx('home'), canShow('rewarded'), canShow('house_ad'), calls] },
    { id: 'privacy/child-directed-audience-never-initializes', preset: 'casual-game', config: { privacy: { audience: 'child_directed' } }, steps: [init, calls, ctx('home'), check('rewarded'), canShow('rewarded'), rewarded, calls] },
    { id: 'entitlements/ads-removed', preset: 'casual-game', config: INTERSTITIALS, steps: [
      init, { op: 'adsRemoved', value: true }, ctx('game_completed'), check('interstitial'), ctx('home'), canShow('rewarded'), rewarded, calls,
    ] },
    { id: 'entitlements/ads-removed-at-start-defers-provider', preset: 'ai-service', config: { entitlements: { keepRewardedForPremium: false } }, steps: [
      { op: 'adsRemoved', value: true }, init, calls, ctx('home'), canShow('rewarded'), { op: 'adsRemoved', value: false }, canShow('rewarded'), calls,
    ] },
    { id: 'connectivity/offline', preset: 'casual-game', online: false, steps: [init, ctx('home'), canShow('rewarded'), rewarded, { op: 'online', online: true }, canShow('rewarded'), calls] },
    { id: 'runtime/disabled-by-app', preset: 'casual-game', steps: [init, ctx('home'), { op: 'runtimeEnabled', value: false }, canShow('rewarded'), rewarded, { op: 'runtimeEnabled', value: true }, canShow('rewarded')] },
    { id: 'config/mode-disabled-never-initializes', preset: 'casual-game', config: { mode: 'disabled' }, steps: [init, calls, ctx('home'), canShow('rewarded'), rewarded, calls] },
    { id: 'provider/not-ready', preset: 'casual-game', steps: [init, ctx('home'), { op: 'ready', format: 'rewarded', ready: false }, check('rewarded'), canShow('rewarded'), rewarded, calls, { op: 'ready', format: 'rewarded', ready: true }, canShow('rewarded')] },
    { id: 'provider/unsupported-format', preset: 'casual-game', config: { ...INTERSTITIALS, frequency: { minimumCompletedSessions: 0, minimumUsageSeconds: 0 } }, provider: { formats: ['rewarded'] }, steps: [init, ctx('game_completed'), check('interstitial'), canShow('interstitial'), calls] },
    { id: 'provider/initialize-fails', preset: 'casual-game', provider: { failInitialize: true }, steps: [init, calls, ctx('home'), check('rewarded'), canShow('rewarded'), rewarded, calls] },
    { id: 'provider/circuit-breaker', preset: 'casual-game', steps: [
      init, ctx('home'), enqueue('rewarded', 'failed', 'throw', 'failed'), rewarded, rewarded, rewarded, check('rewarded'), canShow('rewarded'), rewarded, calls,
      { op: 'advance', ms: 10 * MIN }, canShow('rewarded'), rewarded, calls,
    ] },
    { id: 'interstitial/new-user-then-cooldown-and-session-cap', preset: 'casual-game', config: INTERSTITIALS, steps: [
      init, ctx('game_completed'), check('interstitial'), show('interstitial'),
      { op: 'sessionCompleted' }, { op: 'sessionCompleted' }, { op: 'sessionCompleted' }, ...useFor(10),
      show('interstitial'), check('interstitial'), { op: 'advance', ms: 5 * MIN }, check('interstitial'), { op: 'advance', ms: 5 * MIN }, ctx('level_completed'), show('interstitial'),
      { op: 'advance', ms: 11 * MIN }, ctx('game_completed'), check('interstitial'), show('interstitial'), calls,
    ] },
    { id: 'usage/capped-per-observation-and-not-in-background', preset: 'casual-game', config: INTERSTITIALS, steps: [
      init, ctx('game_completed'), { op: 'sessionCompleted' }, { op: 'sessionCompleted' }, { op: 'sessionCompleted' },
      { op: 'advance', ms: 10 * MIN }, check('interstitial'), ctx('background'), ...useFor(10), ctx('game_completed'), ...useFor(8),
      { op: 'advance', ms: 30_000 }, check('interstitial'), { op: 'advance', ms: 30_000 }, check('interstitial'),
    ] },
    { id: 'interstitial/placements-and-forced-contexts', preset: 'casual-game', config: { ...INTERSTITIALS, frequency: { minimumCompletedSessions: 0, minimumUsageSeconds: 0 } }, steps: [
      init, ctx('home'), check('interstitial'), ctx('app_start'), check('interstitial'), check('app_open'), ctx('game_paused'), check('interstitial'), ctx('game_completed'), check('interstitial'),
      enqueue('interstitial', 'no_fill'), show('interstitial'), check('interstitial'), calls,
    ] },
    // Loading an ad is an ad request: the privacy, entitlement and context checks apply, frequency limits do not.
    { id: 'preload/gated-by-policy', preset: 'casual-game', config: INTERSTITIALS, initialConsent: null, steps: [
      init, ctx('game_completed'), preload('interstitial'), calls, { op: 'consent', consent: OBTAINED },
      ctx('gameplay'), preload('interstitial'), ctx('game_completed'), { op: 'online', online: false }, preload('interstitial'), { op: 'online', online: true },
      preload('interstitial'), check('interstitial'), calls, { op: 'age', age: 'under_age_of_consent' }, ctx('home'), preload('rewarded'), calls,
      { op: 'adsRemoved', value: true }, ctx('game_completed'), preload('interstitial'), ctx('home'), preload('rewarded'), { op: 'age', age: 'child' }, preload('rewarded'), calls,
    ] },
    { id: 'preload/provider-cannot-load', preset: 'casual-game', provider: { failInitialize: true }, steps: [
      init, ctx('home'), preload('rewarded'), preload('banner'), calls,
    ] },
    { id: 'lifecycle/dispose', preset: 'casual-game', steps: [init, ctx('home'), rewarded, { op: 'dispose' }, canShow('rewarded'), rewarded, calls] },
  ];
}

function strip(d: { allowed: boolean; code: string; retryAfterMs?: number }): DecisionExpect {
  return { allowed: d.allowed, code: d.code, ...(d.retryAfterMs !== undefined ? { retryAfterMs: d.retryAfterMs } : {}) };
}

async function run(src: ScenarioSource): Promise<SessionScenario> {
  const clock = createManualClock(SESSION_START_MS);
  const provider = createMockProvider({ ...(src.provider?.formats ? { formats: src.provider.formats } : {}), ...(src.provider?.failInitialize ? { failInitialize: true } : {}) });
  let id = 0;
  const initialConsent = src.initialConsent === undefined ? OBTAINED : src.initialConsent;
  const m = createMonetization({
    appId: 'session-vectors', preset: src.preset, ...(src.config ? { config: src.config } : {}),
    provider, storage: createMemoryStorage(), clock, online: src.online ?? true, age: src.age ?? 'adult',
    testMode: src.testMode ?? true, idGenerator: () => `id-${++id}`,
    ...(initialConsent ? { initialConsent } : {}),
  });
  let seen = 0;
  const steps: SessionStep[] = [];
  for (const step of src.steps) {
    switch (step.op) {
      case 'advance': clock.advance(step.ms); steps.push(step); break;
      case 'context': m.setContext(step.context); steps.push(step); break;
      case 'consent': m.setConsent(step.consent); steps.push(step); break;
      case 'age': m.setAge(step.age); steps.push(step); break;
      case 'online': m.setOnline(step.online); steps.push(step); break;
      case 'adsRemoved': await m.setEntitlements({ adsRemoved: step.value }); steps.push(step); break;
      case 'runtimeEnabled': m.setEnabled(step.value); steps.push(step); break;
      case 'sessionCompleted': m.recordSessionCompleted(); steps.push(step); break;
      case 'ready': provider.setReady(step.format, step.ready); steps.push(step); break;
      case 'enqueue': provider.enqueue(step.format, ...step.outcomes); steps.push(step); break;
      case 'dispose': await m.dispose(); steps.push(step); break;
      case 'initialize': {
        const r = await m.initialize();
        steps.push({ op: 'initialize', expected: { adsActive: r.adsActive, providerStatus: r.providers[0]!.status } });
        break;
      }
      case 'check': steps.push({ ...step, expected: strip(m.check(step.format)) }); break;
      case 'canShow': steps.push({ ...step, expected: strip(await m.canShow(step.format)) }); break;
      case 'preload': steps.push({ ...step, expected: await m.preload(step.format) }); break;
      case 'show': {
        const r = await m.show(step.format);
        steps.push({ ...step, expected: { status: r.status, code: r.decision.code } });
        break;
      }
      case 'showRewarded': {
        const r = await m.showRewarded({ reward: { type: 'coins', amount: 10, ...(step.competitive ? { affectsCompetitiveOutcome: true } : {}) } });
        steps.push({ ...step, expected: { status: r.status, code: r.decision.code, rewardOutcome: r.rewardOutcome, rewardGranted: r.rewardGranted } });
        break;
      }
      case 'calls': {
        const fresh = provider.calls.slice(seen).filter((c) => c.method === 'initialize' || c.method === 'preload' || c.method === 'show' || c.method === 'destroy');
        seen = provider.calls.length;
        steps.push({
          op: 'calls',
          expected: fresh.map((c): ProviderCallRecord => c.method === 'initialize'
            ? { method: 'initialize', options: c.config!.requestOptions, testMode: c.config!.testMode }
            : c.method === 'show' || c.method === 'preload' ? { method: c.method, format: c.format!, options: c.request!.options! } : { method: 'destroy' }),
        });
        break;
      }
    }
  }
  return {
    id: src.id,
    config: m.getPolicy().config,
    initialConsent,
    age: src.age ?? 'adult',
    online: src.online ?? true,
    testMode: src.testMode ?? true,
    provider: { formats: src.provider?.formats ?? null, failInitialize: src.provider?.failInitialize ?? false },
    steps,
  };
}

export async function buildSessionVectors() {
  const list: SessionScenario[] = [];
  for (const s of sources()) list.push(await run(s));
  if (new Set(list.map((s) => s.id)).size !== list.length) throw new Error('duplicate scenario id');
  return {
    $schema: './session-vectors.schema.json',
    version: SESSION_CONFORMANCE_VERSION,
    description:
      'Session (core ad flow) conformance vectors generated from the TypeScript core with the mock provider (pnpm conformance:sync). ' +
      'Each scenario creates one SDK instance at startMs with empty storage, the given config, consent, age, connectivity and a mock provider ' +
      '(all formats unless provider.formats; every format ready; outcome "completed" unless enqueued). Observing steps (initialize, check, canShow, preload, show, ' +
      'showRewarded with reward {type: coins, amount: 10}, calls) must return expected; calls lists the provider initialize/preload/show/destroy calls since the previous calls step.',
    startMs: SESSION_START_MS,
    scenarios: list,
  };
}

export async function serializeSessionVectors(): Promise<string> {
  return JSON.stringify(await buildSessionVectors(), null, 2) + '\n';
}

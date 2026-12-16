import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { AD_FORMATS, APP_CONTEXTS, DECISION_CODES, POLICY_STEPS } from '@brilliance/monetization-config-schema';
import { buildPolicyVectors, serializePolicyVectors } from '../conformance/policy-cases.js';
import { buildFrequencyVectors, serializeFrequencyVectors } from '../conformance/frequency-cases.js';
import { buildSessionVectors, serializeSessionVectors } from '../conformance/session-cases.js';
import { buildUsageVectors, serializeUsageVectors } from '../conformance/usage-cases.js';

const root = join(import.meta.dirname, '..', '..');
const FILE = join(root, 'schemas', 'conformance', 'policy-vectors.json');
const FREQ_FILE = join(root, 'schemas', 'conformance', 'frequency-vectors.json');
const SESSION_FILE = join(root, 'schemas', 'conformance', 'session-vectors.json');
const USAGE_FILE = join(root, 'schemas', 'conformance', 'usage-vectors.json');
const readJson = (p: string) => JSON.parse(readFileSync(join(root, p), 'utf8'));
const ajv = new Ajv2020({ allErrors: true, strict: false });
(addFormats as unknown as { default: (a: Ajv2020) => void }).default(ajv);
const compiled = new Map<string, ReturnType<typeof ajv.compile>>();
const schemaFor = (path: string) => {
  let v = compiled.get(path);
  if (!v) { v = ajv.compile(readJson(path)); compiled.set(path, v); }
  return v;
};

// `pnpm conformance:sync` sets UPDATE_CONFORMANCE=1 to rewrite the file from the engine.
if (process.env.UPDATE_CONFORMANCE === '1') {
  writeFileSync(FILE, serializePolicyVectors());
  writeFileSync(FREQ_FILE, await serializeFrequencyVectors());
  writeFileSync(SESSION_FILE, await serializeSessionVectors());
  writeFileSync(USAGE_FILE, serializeUsageVectors());
}

describe('contract: policy conformance vectors', () => {
  const data = buildPolicyVectors();

  it('schemas/conformance/policy-vectors.json is up to date with the engine (run `pnpm conformance:sync`)', () => {
    expect(existsSync(FILE)).toBe(true);
    expect(readFileSync(FILE, 'utf8')).toBe(serializePolicyVectors());
  });

  it('the file matches its schema; configs and decisions match the platform schemas', () => {
    const file = readJson('schemas/conformance/policy-vectors.json');
    const vectorsSchema = schemaFor('schemas/conformance/policy-vectors.schema.json');
    expect(vectorsSchema(file), JSON.stringify(vectorsSchema.errors)).toBe(true);
    const configSchema = schemaFor('schemas/monetization.schema.json');
    for (const [id, cfg] of Object.entries(file.configs)) expect(configSchema(cfg), `${id}: ${JSON.stringify(configSchema.errors)}`).toBe(true);
    const policySchema = schemaFor('schemas/policy.schema.json');
    for (const v of file.vectors) {
      const decision = { ...v.expected, reason: 'x' };
      expect(policySchema(decision), `${v.id}: ${JSON.stringify(policySchema.errors)}`).toBe(true);
    }
  });

  it('covers every format, context, policy step and every reachable decision code', () => {
    const formats = new Set(data.vectors.map((v) => v.input.format));
    const contexts = new Set(data.vectors.map((v) => v.input.context));
    const steps = new Set(data.vectors.map((v) => v.expected.step));
    const codes = new Set(data.vectors.map((v) => v.expected.code));
    for (const f of AD_FORMATS) expect(formats.has(f), f).toBe(true);
    for (const c of APP_CONTEXTS) expect(contexts.has(c), c).toBe(true);
    for (const s of POLICY_STEPS) expect(steps.has(s), s).toBe(true);
    expect(steps.has(null)).toBe(true);
    // NO_FILL comes from the provider after the policy allowed a request, never from the engine.
    for (const c of DECISION_CODES.filter((x) => x !== 'NO_FILL')) expect(codes.has(c), c).toBe(true);
  });

  it('pins the safety floor: no vector allows a forced ad in an unsafe context or a third-party ad for a child', () => {
    for (const v of data.vectors) {
      if (!v.expected.allowed) continue;
      expect(['gameplay', 'multiplayer_active', 'screen_mirroring', 'payment_active', 'authentication', 'background'], v.id).not.toContain(v.input.context);
      if (v.input.age === 'child') expect(v.input.format, v.id).toBe('house_ad');
    }
  });
});

describe('contract: frequency conformance vectors', () => {
  it('schemas/conformance/frequency-vectors.json is up to date with the engine (run `pnpm conformance:sync`)', async () => {
    expect(existsSync(FREQ_FILE)).toBe(true);
    expect(readFileSync(FREQ_FILE, 'utf8')).toBe(await serializeFrequencyVectors());
  });

  it('the file matches its schema and every scenario config is a valid frequency config', () => {
    const file = readJson('schemas/conformance/frequency-vectors.json');
    const schema = schemaFor('schemas/conformance/frequency-vectors.schema.json');
    expect(schema(file), JSON.stringify(schema.errors)).toBe(true);
    const configSchema = schemaFor('schemas/monetization.schema.json');
    const base = readJson('presets/casual-game.json');
    for (const s of file.scenarios) {
      const cfg = { ...base, frequency: s.frequency };
      expect(configSchema(cfg), `${s.id}: ${JSON.stringify(configSchema.errors)}`).toBe(true);
    }
  });

  it('covers every frequency code, an allowed check, retry hints and restarts', async () => {
    const data = await buildFrequencyVectors();
    const checks = data.scenarios.flatMap((s) => s.steps).filter((s) => s.op === 'check' || s.op === 'checkNewUser');
    const codes = new Set<string>(checks.map((c) => ('expected' in c ? c.expected?.code ?? 'OK' : 'OK')));
    for (const c of ['OK', 'COOLDOWN_ACTIVE', 'DAILY_LIMIT_REACHED', 'SESSION_LIMIT_REACHED', 'NEW_USER_PROTECTION']) expect(codes.has(c), c).toBe(true);
    expect(checks.some((c) => 'expected' in c && c.expected?.retryAfterMs !== undefined)).toBe(true);
    expect(data.scenarios.some((s) => s.steps.some((x) => x.op === 'restart'))).toBe(true);
    expect(data.scenarios.some((s) => s.steps.some((x) => x.op === 'setClock'))).toBe(true);
  });
});

describe('contract: session conformance vectors', () => {
  it('schemas/conformance/session-vectors.json is up to date with the core (run `pnpm conformance:sync`)', async () => {
    expect(existsSync(SESSION_FILE)).toBe(true);
    expect(readFileSync(SESSION_FILE, 'utf8')).toBe(await serializeSessionVectors());
  });

  it('the file matches its schema and every scenario config is a valid monetization config', () => {
    const file = readJson('schemas/conformance/session-vectors.json');
    const schema = schemaFor('schemas/conformance/session-vectors.schema.json');
    expect(schema(file), JSON.stringify(schema.errors)).toBe(true);
    const configSchema = schemaFor('schemas/monetization.schema.json');
    for (const s of file.scenarios) expect(configSchema(s.config), `${s.id}: ${JSON.stringify(configSchema.errors)}`).toBe(true);
  });

  it('covers every show status, reward outcome, deferred and failed providers, and the circuit breaker', async () => {
    const data = await buildSessionVectors();
    const steps = data.scenarios.flatMap((s) => s.steps);
    const statuses = new Set(steps.flatMap((s) => (s.op === 'show' || s.op === 'showRewarded') && s.expected ? [s.expected.status] : []));
    for (const st of ['completed', 'dismissed', 'failed', 'no_fill', 'blocked']) expect(statuses.has(st), st).toBe(true);
    const outcomes = new Set(steps.flatMap((s) => s.op === 'showRewarded' && s.expected ? [s.expected.rewardOutcome] : []));
    for (const o of ['granted', 'not_earned', 'not_started']) expect(outcomes.has(o), o).toBe(true);
    const inits = new Set(steps.flatMap((s) => s.op === 'initialize' && s.expected ? [s.expected.providerStatus] : []));
    for (const p of ['ready', 'deferred', 'failed']) expect(inits.has(p), p).toBe(true);
    const codes = new Set(steps.flatMap((s) => (s.op === 'check' || s.op === 'canShow' || s.op === 'show' || s.op === 'showRewarded') && s.expected ? [s.expected.code] : []));
    for (const c of DECISION_CODES.filter((x) => x !== 'AD_ALREADY_SHOWING' && x !== 'UNSUPPORTED_FORMAT')) expect(codes.has(c), c).toBe(true);
  });

  it('preloads both ways, and never loads what the privacy, entitlement or context checks would block', async () => {
    const data = await buildSessionVectors();
    const preloads = data.scenarios.flatMap((s) => s.steps.flatMap((x) => (x.op === 'preload' ? [x.expected] : [])));
    expect(preloads).toContain(true);
    expect(preloads).toContain(false);
    const gated = data.scenarios.find((x) => x.id === 'preload/gated-by-policy')!;
    const loaded = gated.steps.flatMap((x) => (x.op === 'calls' && x.expected ? x.expected.filter((c) => c.method === 'preload') : []));
    // interstitial once consent, a safe context and connectivity are back; rewarded for the under-age user and while ads are removed
    expect(loaded.map((c) => c.format)).toEqual(['interstitial', 'rewarded', 'rewarded']);
    expect(loaded.every((c) => c.options?.personalized === false)).toBe(true);
    expect(loaded[1]!.options?.underAgeOfConsent).toBe(true);
  });

  it('pins privacy: no provider call before consent, for children or when ads are off', async () => {
    const data = await buildSessionVectors();
    for (const id of ['consent/default-unknown-defers-provider', 'privacy/child-blocks-and-never-initializes', 'privacy/child-directed-preset', 'config/mode-disabled-never-initializes', 'preload/gated-by-policy']) {
      const s = data.scenarios.find((x) => x.id === id)!;
      const firstCalls = s.steps.find((x) => x.op === 'calls');
      expect(firstCalls && firstCalls.op === 'calls' ? firstCalls.expected : null, id).toEqual([]);
    }
  });
});

describe('contract: AI usage conformance vectors', () => {
  it('schemas/conformance/usage-vectors.json is up to date with the engine (run `pnpm conformance:sync`)', () => {
    expect(existsSync(USAGE_FILE)).toBe(true);
    expect(readFileSync(USAGE_FILE, 'utf8')).toBe(serializeUsageVectors());
  });

  it('the file matches its schema and every scenario ai is a valid ai config', () => {
    const file = readJson('schemas/conformance/usage-vectors.json');
    const schema = schemaFor('schemas/conformance/usage-vectors.schema.json');
    expect(schema(file), JSON.stringify(schema.errors)).toBe(true);
    const configSchema = schemaFor('schemas/monetization.schema.json');
    const base = readJson('presets/ai-service.json');
    for (const s of file.scenarios) expect(configSchema({ ...base, ai: s.ai }), `${s.id}: ${JSON.stringify(configSchema.errors)}`).toBe(true);
  });

  it('covers every code, offer and grant outcome, clock rollback and the reference cap', () => {
    const data = buildUsageVectors();
    const steps = data.scenarios.flatMap((s) => s.steps);
    const codes = new Set<string>(steps.flatMap((s) => (s.op === 'evaluate' && s.expected ? [s.expected.code] : [])));
    for (const c of ['ALLOWED', 'AI_DISABLED', 'AI_CONSENT_REQUIRED', 'DAILY_QUOTA_REACHED', 'MONTHLY_QUOTA_REACHED']) expect(codes.has(c), c).toBe(true);
    const offers = new Set<string>(steps.flatMap((s) => (s.op === 'evaluate' && s.expected ? s.expected.offers : [])));
    for (const o of ['rewarded_top_up', 'upgrade']) expect(offers.has(o), o).toBe(true);
    const outcomes = new Set<string>(steps.flatMap((s) => (s.op === 'grant' && s.expected ? [s.expected] : [])));
    for (const o of ['granted', 'duplicate', 'limit_reached', 'disabled', 'invalid']) expect(outcomes.has(o), o).toBe(true);
    expect(steps.some((s) => s.op === 'evaluate' && s.expected?.totalRemaining === null)).toBe(true);
    expect(steps.some((s) => s.op === 'setClock')).toBe(true);
    expect(steps.some((s) => s.op === 'grant' && s.expectedState?.refs.length === 200)).toBe(true);
  });

  it('pins the ad rules: rewarded top-ups are offered on the free tier only', () => {
    const data = buildUsageVectors();
    for (const s of data.scenarios) {
      for (const step of s.steps) {
        if (step.op === 'evaluate' && step.expected?.offers.includes('rewarded_top_up')) expect(step.expected.tier, s.id).toBe(s.ai.freeTier);
      }
    }
  });
});

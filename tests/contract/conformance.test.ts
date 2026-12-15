import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { AD_FORMATS, APP_CONTEXTS, DECISION_CODES, POLICY_STEPS } from '@brilliance/monetization-config-schema';
import { buildPolicyVectors, serializePolicyVectors } from '../conformance/policy-cases.js';
import { buildFrequencyVectors, serializeFrequencyVectors } from '../conformance/frequency-cases.js';

const root = join(import.meta.dirname, '..', '..');
const FILE = join(root, 'schemas', 'conformance', 'policy-vectors.json');
const FREQ_FILE = join(root, 'schemas', 'conformance', 'frequency-vectors.json');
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

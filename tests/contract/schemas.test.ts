import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import {
  AD_FORMATS,
  APP_CONTEXTS,
  DECISION_CODES,
  PRESETS,
  PRESET_IDS,
  createManualClock,
  createMemoryStorage,
  createMockProvider,
  createMonetization,
  evaluatePolicy,
  getPreset,
  validateConfig,
  type AppContext,
  type MonetizationEvent,
} from '@brilliance/monetization';
import { passingInput } from '../fixtures/policy.js';

const root = join(import.meta.dirname, '..', '..');
const readJson = (p: string) => JSON.parse(readFileSync(join(root, p), 'utf8'));
const ajv = new Ajv2020({ allErrors: true, strict: false });
(addFormats as unknown as { default: (a: Ajv2020) => void }).default(ajv);
const configSchema = ajv.compile(readJson('schemas/monetization.schema.json'));
const policySchema = ajv.compile(readJson('schemas/policy.schema.json'));
const eventSchema = ajv.compile(readJson('schemas/event.schema.json'));
const provider = readJson('schemas/provider.schema.json');
ajv.addSchema(provider);
const adResultSchema = ajv.getSchema(`${provider.$id}#/$defs/adResult`)!;

describe('schemas ↔ TypeScript enums', () => {
  it('context, format and decision-code enums match', () => {
    const s = readJson('schemas/policy.schema.json');
    expect(s.properties.context.enum).toEqual([...APP_CONTEXTS]);
    expect(s.properties.format.enum).toEqual([...AD_FORMATS]);
    expect(s.properties.code.enum).toEqual([...DECISION_CODES]);
  });
});

describe('presets/*.json', () => {
  const files = readdirSync(join(root, 'presets')).filter((f) => f.endsWith('.json'));
  it('one file per preset id', () => {
    expect(files.map((f) => f.replace('.json', '')).sort()).toEqual([...PRESET_IDS].sort());
  });
  it.each(files)('%s validates against the schema and matches the bundled preset', (file) => {
    const doc = readJson(`presets/${file}`);
    expect(configSchema(doc), JSON.stringify(configSchema.errors)).toBe(true);
    const { $schema: _s, ...rest } = doc;
    expect(rest).toEqual(PRESETS[doc.preset as keyof typeof PRESETS]);
  });
});

describe('hand-written validator agrees with the JSON Schema', () => {
  // Each mutation is applied to a valid preset; both validators must agree on accept/reject.
  const mutations: [string, (c: Record<string, any>) => void][] = [
    ['valid as-is', () => undefined],
    ['extra root prop', (c) => { c.extra = 1; }],
    ['bad schemaVersion', (c) => { c.schemaVersion = '2.0.0'; }],
    ['bad preset', (c) => { c.preset = 'x'; }],
    ['custom preset', (c) => { c.preset = 'custom'; }],
    ['enabled string', (c) => { c.enabled = 'true'; }],
    ['bad mode', (c) => { c.mode = 'max'; }],
    ['missing format', (c) => { delete c.formats.native; }],
    ['extra format', (c) => { c.formats.video = false; }],
    ['negative frequency', (c) => { c.frequency.maxRewardedPerDay = -1; }],
    ['float frequency', (c) => { c.frequency.maxRewardedPerDay = 1.5; }],
    ['missing optional rewardedCooldown', (c) => { delete c.frequency.rewardedCooldownSeconds; }],
    ['out-of-range (clamped, still valid)', (c) => { c.frequency.interstitialCooldownSeconds = 1; }],
    ['unknown placement format', (c) => { c.placements.video = ['home']; }],
    ['unknown context', (c) => { c.placements.rewarded = ['moon']; }],
    ['blocked not array', (c) => { c.blockedContexts = 'home'; }],
    ['bad audience', (c) => { c.privacy.audience = 'kids'; }],
    ['missing consentRequired', (c) => { delete c.privacy.consentRequired; }],
    ['app usage gated by ads', (c) => { c.failSafe.allowAppUsageWithoutAds = false; }],
    ['extra privacy prop', (c) => { c.privacy.trackEverything = true; }],
    ['missing entitlements', (c) => { delete c.entitlements; }],
  ];
  it.each(mutations)('%s', (_name, mutate) => {
    for (const id of PRESET_IDS) {
      const c = structuredClone(getPreset(id)) as Record<string, any>;
      mutate(c);
      expect(validateConfig(c).ok, id).toBe(configSchema(c));
    }
  });
});

describe('runtime output conforms to schemas', () => {
  it('every policy decision across formats × contexts conforms to policy.schema.json', () => {
    for (const format of AD_FORMATS) {
      for (const context of APP_CONTEXTS) {
        for (const overrides of [{}, { age: 'child' as const }, { killSwitch: true }, { online: false }, { frequency: { ok: false, retryAfterMs: 10 } }]) {
          const d = evaluatePolicy(passingInput({ format, context: context as AppContext, ...overrides }));
          expect(policySchema(d), `${format}@${context} ${JSON.stringify(policySchema.errors)}`).toBe(true);
        }
      }
    }
  });

  it('SDK events and ad results conform to event.schema.json / provider.schema.json', async () => {
    const mock = createMockProvider({ revenueMicros: { rewarded: 1200 } });
    const m = createMonetization({ appId: 'contract', provider: mock, storage: createMemoryStorage(), clock: createManualClock(), online: true, initialConsent: { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false } });
    const events: MonetizationEvent[] = [];
    m.on('*', (e) => events.push(e));
    await m.initialize();
    m.setContext('home');
    const r = await m.showRewarded({ reward: { type: 'hint', amount: 1 } });
    m.setContext('gameplay');
    await m.showRewarded({ reward: { type: 'hint', amount: 1 } });
    expect(adResultSchema(r.result)).toBe(true);
    expect(events.length).toBeGreaterThan(5);
    for (const e of events) expect(eventSchema(e), JSON.stringify(eventSchema.errors)).toBe(true);
  });
});

describe('house-ad-catalog.schema.json ↔ validateCatalog', async () => {
  const { validateCatalog } = await import('@brilliance/monetization');
  const { catalog } = await import('../fixtures/house-ads.js');
  const schema = ajv.compile(readJson('schemas/house-ad-catalog.schema.json'));
  const item = { id: 'a', title: 't', url: '/x' };
  const cases: unknown[] = [
    catalog,
    { schemaVersion: '1.0.0', items: [] },
    { schemaVersion: '1.2.3', items: [item] },
    { schemaVersion: '2.0.0', items: [] },
    { schemaVersion: '1.0.0', items: [{ ...item, url: 'http://x.example' }] },
    { schemaVersion: '1.0.0', items: [{ ...item, url: '//x.example' }] },
    { schemaVersion: '1.0.0', items: [{ ...item, url: 'https://x.example/p?q=1' }] },
    { schemaVersion: '1.0.0', items: [{ ...item, title: '' }] },
    { schemaVersion: '1.0.0', items: [{ ...item, title: '   ' }] },
    { schemaVersion: '1.0.0', items: [{ ...item, weight: 1.5 }] },
    { schemaVersion: '1.0.0', items: [{ ...item, contexts: ['gameplay'] }] },
    { schemaVersion: '1.0.0', items: [{ ...item, contexts: ['lobby'] }] },
    { schemaVersion: '1.0.0', items: [{ ...item, startsAt: '2026-12-01' }] },
    { schemaVersion: '1.0.0', items: [{ ...item, startsAt: '2026-12-01T00:00:00+09:00' }] },
    { schemaVersion: '1.0.0', items: [{ ...item, locales: ['en-US', 'ko'] }] },
    { schemaVersion: '1.0.0', items: [{ ...item, locales: ['english'] }] },
    { schemaVersion: '1.0.0', items: [{ ...item, extra: true }] },
    { schemaVersion: '1.0.0', items: [{ id: 'a', title: 't' }] },
  ];
  it.each(cases.map((c, i) => [i, c]))('case %i: schema and validator agree', (_i, c) => {
    expect(validateCatalog(c).ok).toBe(schema(c));
  });
});

import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { EXIT, run, type Io } from '@brilliance/monetization-cli';
import { getPreset } from '@brilliance/monetization-config-schema';

const root = join(import.meta.dirname, '..', '..');
const ajv = new Ajv2020({ allErrors: true, strict: false });
(addFormats as unknown as { default: (a: Ajv2020) => void }).default(ajv);
const reportSchema = ajv.compile(JSON.parse(readFileSync(join(root, 'schemas/report.schema.json'), 'utf8')));

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'bum-'));
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(join(dir, p, '..'), { recursive: true });
    writeFileSync(join(dir, p), c);
  }
  return dir;
}

async function bum(cwd: string, ...argv: string[]) {
  let stdout = '';
  let stderr = '';
  const io: Io = { cwd, out: (t) => { stdout += `${t}\n`; }, err: (t) => { stderr += `${t}\n`; }, now: () => new Date('2026-12-14T00:00:00Z') };
  const code = await run(argv, io);
  return { code, stdout, stderr, json: () => JSON.parse(stdout) };
}

const pkg = (o: Record<string, unknown>) => JSON.stringify({ name: 'fixture', ...o });
const validConfig = JSON.stringify({ $schema: 'x', ...getPreset('casual-game') });

describe('bum — general', () => {
  it('prints help and version; rejects unknown commands and flags', async () => {
    expect((await bum(tmpdir())).stdout).toMatch(/Usage: bum/);
    expect((await bum(tmpdir(), '--version')).stdout.trim()).toBe('0.1.0');
    expect((await bum(tmpdir(), 'frobnicate')).code).toBe(EXIT.ERROR);
    expect((await bum(tmpdir(), 'detect', '--bogus')).code).toBe(EXIT.ERROR);
    expect((await bum(tmpdir(), 'detect', '--format', 'xml')).code).toBe(EXIT.ERROR);
  });

  it.each(['report', 'optimize', 'test', 'migrate', 'update'])('planned command %s reports "not implemented" (exit 2)', async (cmd) => {
    const r = await bum(tmpdir(), cmd);
    expect(r.code).toBe(EXIT.ERROR);
    expect(r.stderr).toMatch(/not implemented yet/);
  });

  it.each(['detect', 'init', 'validate', 'audit', 'doctor', 'simulate', 'integrate', 'disable'])('%s --help', async (cmd) => {
    const r = await bum(tmpdir(), cmd, '--help');
    expect(r.code).toBe(EXIT.OK);
    expect(r.stdout).toMatch(new RegExp(`bum ${cmd}`));
  });
});

describe('bum detect', () => {
  it('detects a Capacitor + React game with Firebase and AdMob', async () => {
    const dir = project({
      'package.json': pkg({ description: 'a puzzle game', dependencies: { react: '19', '@capacitor/core': '8', phaser: '3', firebase: '11', '@capacitor-community/admob': '7' }, devDependencies: { vite: '7', vitest: '5' } }),
      'pnpm-lock.yaml': '',
      'firebase.json': JSON.stringify({ hosting: {}, firestore: {} }),
      'android/app/build.gradle': '',
      'ios/App/Podfile': '',
    });
    const r = await bum(dir, 'detect', '--format', 'json');
    expect(r.code).toBe(0);
    const rep = r.json();
    expect(reportSchema(rep), JSON.stringify(reportSchema.errors)).toBe(true);
    expect(rep.data).toMatchObject({
      packageManager: 'pnpm',
      frameworks: expect.arrayContaining(['react', 'vite', 'capacitor', 'phaser']),
      platforms: { web: true, ios: true, android: true },
      firebase: { used: true, services: expect.arrayContaining(['firestore', 'hosting', 'web-sdk']) },
      adSdks: ['AdMob (Capacitor)'],
      suggestedPreset: 'casual-game',
      testTools: ['vitest'],
    });
    expect(existsSync(join(dir, 'reports/monetization-detect.json'))).toBe(true);
  });

  it.each([
    [{ dependencies: { openai: '4' } }, 'ai-service'],
    [{ description: 'CSAT quiz study app' }, 'education-app'],
    [{ description: 'community feed' }, 'community-app'],
    [{ description: 'Kids drawing app' }, 'child-safe'],
    [{ description: 'online game', dependencies: { 'socket.io-client': '4' } }, 'multiplayer-game'],
    [{}, 'utility-app'],
  ])('suggests a preset from %j', async (p, preset) => {
    const r = await bum(project({ 'package.json': pkg(p) }), 'detect', '--format', 'json', '--no-save');
    expect(r.json().data.suggestedPreset).toBe(preset);
  });

  it('detects Flutter projects and renders text / markdown', async () => {
    const dir = project({ 'pubspec.yaml': 'dependencies:\n  google_mobile_ads: ^5\n  firebase_core: ^3\n  in_app_purchase: ^3\n' });
    const text = await bum(dir, 'detect', '--no-save');
    expect(text.stdout).toMatch(/flutter/);
    expect(text.stdout).toMatch(/AdMob \(Flutter\)/);
    expect((await bum(dir, 'detect', '--format', 'md', '--no-save')).stdout).toMatch(/^# Monetization detection/);
  });
});

describe('bum init / validate / disable', () => {
  it('creates a valid config, refuses to overwrite, and validates it', async () => {
    const dir = project({ 'package.json': pkg({ dependencies: { phaser: '3' } }) });
    expect((await bum(dir, 'init')).stdout).toMatch(/casual-game/);
    expect((await bum(dir, 'init')).code).toBe(EXIT.VIOLATION);
    expect((await bum(dir, 'init', '--preset', 'ai-service', '--force', '--format', 'json')).json()).toMatchObject({ preset: 'ai-service', presetReason: 'explicit' });
    expect((await bum(dir, 'init', '--preset', 'nope', '--force')).code).toBe(EXIT.ERROR);
    const v = await bum(dir, 'validate', '--format', 'json');
    expect(v.code).toBe(0);
    expect(v.json()).toMatchObject({ valid: true, effective: { preset: 'ai-service' } });
    expect((await bum(dir, 'validate')).stdout).toMatch(/is valid/);
  });

  it('validate reports errors (exit 1) and missing config (exit 3)', async () => {
    const bad = project({ 'monetization.config.json': JSON.stringify({ ...getPreset('casual-game'), mode: 'max', frequency: { ...getPreset('casual-game').frequency, interstitialCooldownSeconds: 1 } }) });
    const r = await bum(bad, 'validate');
    expect(r.code).toBe(EXIT.VIOLATION);
    expect(r.stdout).toMatch(/error {3}mode/);
    expect(r.stdout).toMatch(/warning interstitialCooldownSeconds|warning frequency.interstitialCooldownSeconds/);
    const missing = await bum(project({}), 'validate', '--format', 'json');
    expect(missing.code).toBe(EXIT.MISSING_EVIDENCE);
    expect(missing.json().valid).toBe(false);
    expect((await bum(project({ 'monetization.config.json': '{oops' }), 'validate')).code).toBe(EXIT.VIOLATION);
  });

  it('disable is a dry run unless --apply', async () => {
    const dir = project({ 'monetization.config.json': validConfig });
    expect((await bum(dir, 'disable')).stdout).toMatch(/Dry run/);
    expect(JSON.parse(readFileSync(join(dir, 'monetization.config.json'), 'utf8')).enabled).toBe(true);
    await bum(dir, 'disable', '--apply');
    expect(JSON.parse(readFileSync(join(dir, 'monetization.config.json'), 'utf8')).enabled).toBe(false);
    expect((await bum(dir, 'disable')).stdout).toMatch(/already disabled/);
    expect((await bum(project({}), 'disable')).code).toBe(EXIT.MISSING_EVIDENCE);
  });
});

describe('bum audit', () => {
  it('passes a clean project and writes both report formats', async () => {
    const dir = project({ 'package.json': pkg({}), 'monetization.config.json': validConfig, 'src/app.ts': "import { createMonetization } from '@brilliance/monetization';\n" });
    const r = await bum(dir, 'audit');
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/Audit: PASS/);
    const rep = JSON.parse(readFileSync(join(dir, 'reports/monetization-audit.json'), 'utf8'));
    expect(reportSchema(rep), JSON.stringify(reportSchema.errors)).toBe(true);
    expect(rep).toMatchObject({ reportType: 'monetization-audit', status: 'pass', decision: { releaseBlocked: false }, project: { root: '.' } });
    expect(readFileSync(join(dir, 'reports/monetization-audit.md'), 'utf8')).toMatch(/# Monetization audit/);
  });

  it('flags policy bypasses, secrets, live ad ids and unsafe config', async () => {
    const childCfg = { ...getPreset('child-safe'), formats: { ...getPreset('child-safe').formats, interstitial: true, appOpen: true }, placements: { interstitial: ['gameplay'] } };
    const dir = project({
      'package.json': pkg({ dependencies: { '@capacitor-community/admob': '7' } }),
      'monetization.config.json': JSON.stringify(childCfg),
      'src/ads.ts': "import { AdMob } from '@capacitor-community/admob';\nexport const show = () => AdMob.showInterstitial();\nconst unit = 'ca-app-pub-1234567890123456/1234567890';\nconst sample = 'ca-app-pub-3940256099942544/1033173712';\nexport const cfg = { testMode: false };\n",
      'src/providers/admob.ts': "import { AdMob } from '@capacitor-community/admob';\n",
      'tests/ads.test.ts': "const u = 'ca-app-pub-1234567890123456/1234567890';\n",
      'keys/sa.json': JSON.stringify({ type: 'service_account', project_id: 'x' }, null, 1),
      'src/pk.txt.ts': `const k = '-----BEGIN ${'PRIVATE'} KEY-----';\n`,
    });
    const r = await bum(dir, 'audit', '--format', 'json', '--no-save');
    expect(r.code).toBe(EXIT.VIOLATION);
    const rep = r.json();
    expect(reportSchema(rep), JSON.stringify(reportSchema.errors)).toBe(true);
    const ids = rep.findings.map((f: { id: string; file?: string }) => `${f.id}:${f.file ?? ''}`);
    expect(ids).toEqual(expect.arrayContaining([
      'UM001:src/ads.ts', 'UM002:src/ads.ts', 'UM002:tests/ads.test.ts', 'UM003:keys/sa.json', 'UM003:src/pk.txt.ts',
      'UM005:monetization.config.json', 'UM006:monetization.config.json', 'UM007:monetization.config.json', 'UM010:monetization.config.json',
      'UM011:src/ads.ts', 'UM012:',
    ]));
    // Adapter files may import the SDK.
    expect(ids).not.toContain('UM001:src/providers/admob.ts');
    // Google's sample publisher id is not flagged.
    expect(rep.findings.filter((f: { id: string; line?: number }) => f.id === 'UM002' && f.line === 4)).toHaveLength(0);
    expect(rep.decision.releaseBlocked).toBe(true);
    expect(rep.findings[0].severity).toBe('error');
  });

  it('--strict fails on warnings; config problems are reported', async () => {
    const withInterstitial = project({ 'monetization.config.json': JSON.stringify({ ...getPreset('casual-game'), formats: { ...getPreset('casual-game').formats, interstitial: true, banner: true }, privacy: { ...getPreset('casual-game').privacy, personalizedAdsDefault: true, consentRequired: false } }) });
    expect((await bum(withInterstitial, 'audit', '--no-save')).code).toBe(0);
    const strict = await bum(withInterstitial, 'audit', '--strict', '--no-save', '--format', 'md');
    expect(strict.code).toBe(EXIT.VIOLATION);
    expect(strict.stdout).toMatch(/UM009/);
    const invalid = await bum(project({ 'monetization.config.json': JSON.stringify({ enabled: 'yes' }) }), 'audit', '--no-save', '--format', 'json');
    expect(invalid.json().findings.some((f: { id: string }) => f.id === 'UM004')).toBe(true);
    const broken = await bum(project({ 'monetization.config.json': '{' }), 'audit', '--no-save', '--format', 'json');
    expect(broken.json().findings[0]).toMatchObject({ id: 'UM008', severity: 'error' });
    const none = await bum(project({}), 'audit', '--no-save', '--format', 'json');
    expect(none.json().findings[0]).toMatchObject({ id: 'UM008', severity: 'info' });
  });
});

describe('bum doctor', () => {
  it('reports checks and fails on an invalid config', async () => {
    const ok = await bum(project({ 'package.json': pkg({ dependencies: { react: '19', 'react-native-google-mobile-ads': '14' } }), 'monetization.config.json': validConfig, ios: '', 'android/x': '' }), 'doctor', '--format', 'json');
    expect(ok.code).toBe(0);
    const checks = ok.json().data.checks.map((c: { id: string }) => c.id);
    expect(checks).toEqual(expect.arrayContaining(['node', 'config', 'audience', 'ad-sdk', 'android']));
    expect((await bum(project({ 'monetization.config.json': '{"enabled":1}' }), 'doctor')).code).toBe(EXIT.VIOLATION);
    expect((await bum(project({}), 'doctor')).stdout).toMatch(/not found/);
    expect((await bum(project({}), 'doctor', '--format', 'md')).stdout).toMatch(/# bum doctor/);
  });
});

describe('bum simulate', () => {
  it('reproduces the spec example and writes revenue-simulation.json', async () => {
    const dir = project({});
    const r = await bum(dir, 'simulate', '--revenue', '75000', '--cost', '50000');
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/150%/);
    const rep = JSON.parse(readFileSync(join(dir, 'reports/revenue-simulation.json'), 'utf8'));
    expect(reportSchema(rep)).toBe(true);
    expect(rep.data.result).toMatchObject({ ratio: 150, targetRevenue: 65000, surplus: 25000, gapToTarget: 10000 });
  });

  it('reads cost from a cost-optimizer report and applies store fees', async () => {
    const dir = project({ '.cost/reports/latest.json': JSON.stringify({ schemaVersion: '1.0.0', tool: { name: 'brilliance-cost-optimizer', version: '1.0.0' }, cost: { currency: 'USD', basis: 'measured', monthlyCurrent: 100 } }) });
    const r = await bum(dir, 'simulate', '--gross-revenue', '200', '--fee', '30', '--format', 'json', '--no-save');
    expect(r.json().summary).toMatchObject({ monthlyNetRevenue: 140, monthlyCost: 100, costBasis: 'measured', currency: 'USD', ratio: 140, status: 'above_target' });
    const bad = project({ '.cost/reports/latest.json': JSON.stringify({ tool: { name: 'other' } }) });
    expect((await bum(bad, 'simulate', '--revenue', '1')).code).toBe(EXIT.MISSING_EVIDENCE);
  });

  it('adds recommendations from metrics; missing inputs → exit 3; bad numbers → exit 2', async () => {
    const dir = project({ 'metrics.json': JSON.stringify({ last7d: { days: 7, impressions: 2000 }, last30d: { days: 30, impressions: 9000 } }) });
    const r = await bum(dir, 'simulate', '--revenue', '300', '--cost', '100', '--metrics', 'metrics.json', '--no-save');
    expect(r.stdout).toMatch(/reduce_forced_ad_frequency/);
    expect((await bum(dir, 'simulate', '--revenue', '300', '--cost', '100', '--metrics', 'nope.json')).code).toBe(EXIT.MISSING_EVIDENCE);
    expect((await bum(project({}), 'simulate', '--revenue', '10')).code).toBe(EXIT.MISSING_EVIDENCE);
    expect((await bum(project({}), 'simulate', '--revenue', 'ten', '--cost', '1')).code).toBe(EXIT.ERROR);
    expect((await bum(project({}), 'simulate', '--revenue', '1', '--cost', '-1')).code).toBe(EXIT.ERROR);
    expect((await bum(project({}), 'simulate', '--revenue', '50', '--cost', '100', '--format', 'md', '--no-save')).stdout).toMatch(/# Revenue simulation/);
  });
});

describe('bum integrate', () => {
  it('produces a dry-run plan and never modifies source files', async () => {
    const dir = project({ 'package.json': pkg({ dependencies: { react: '19', phaser: '3' } }), 'pnpm-lock.yaml': '', 'src/ads.ts': "import { AdMob } from '@capacitor-community/admob';\n" });
    const before = readFileSync(join(dir, 'src/ads.ts'), 'utf8');
    const r = await bum(dir, 'integrate', '--preset', 'casual-game', '--dry-run');
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/pnpm add @brilliance\/monetization @brilliance\/monetization-react/);
    expect(r.stdout).toMatch(/src\/ads\.ts/);
    expect(readFileSync(join(dir, 'src/ads.ts'), 'utf8')).toBe(before);
    expect(existsSync(join(dir, 'reports/integration-plan.md'))).toBe(true);
    expect(reportSchema(JSON.parse(readFileSync(join(dir, 'reports/integration-plan.json'), 'utf8')))).toBe(true);
    expect((await bum(dir, 'integrate', '--apply')).code).toBe(EXIT.ERROR);
    expect((await bum(dir, 'integrate', '--preset', 'x')).code).toBe(EXIT.ERROR);
    expect((await bum(project({ 'package.json': pkg({}), 'package-lock.json': '' }), 'integrate', '--no-save', '--format', 'json')).json().summary.preset).toBe('utility-app');
  });
});

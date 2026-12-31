import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { EXIT, run, type Io } from '@brilliance/monetization-cli';
import { getPreset } from '@brilliance/monetization-config-schema';

const root = join(import.meta.dirname, '..', '..');
// Expected versions come from package.json, so a release bump (pnpm release:version) does not break the tests.
const pkgVersion = (dir: string): string => (JSON.parse(readFileSync(join(root, 'packages', dir, 'package.json'), 'utf8')) as { version: string }).version;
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
    expect((await bum(tmpdir(), '--version')).stdout.trim()).toBe(pkgVersion('cli'));
    expect((await bum(tmpdir(), 'frobnicate')).code).toBe(EXIT.ERROR);
    expect((await bum(tmpdir(), 'detect', '--bogus')).code).toBe(EXIT.ERROR);
    expect((await bum(tmpdir(), 'detect', '--format', 'xml')).code).toBe(EXIT.ERROR);
  });

  it('lists every top-level command as implemented (Phase 5: report, optimize, update)', async () => {
    const help = (await bum(tmpdir())).stdout;
    expect(help).not.toMatch(/Planned/);
    for (const cmd of ['report', 'economics', 'optimize', 'update']) expect(help).toMatch(new RegExp(`^  ${cmd} `, 'm'));
  });

  it.each(['detect', 'init', 'validate', 'audit', 'doctor', 'simulate', 'integrate', 'migrate', 'test', 'remote-config', 'report', 'economics', 'optimize', 'update', 'disable', 'evidence', 'revenue-export', 'experiment'])('%s --help', async (cmd) => {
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
  it('UM013: purchases without a restore entry point (App Store 3.1.1); UM014: AI data sharing without permission (5.1.2(i))', async () => {
    const ai = { ...getPreset('ai-service') };
    ai.ai = { ...ai.ai!, dataSharingConsentRequired: false };
    const files = {
      'package.json': pkg({}),
      'monetization.config.json': JSON.stringify(ai),
      'src/app.ts': "import { createRevenueCatEntitlementSource } from '@brilliance/monetization-adapter-revenuecat';\nexport const s = createRevenueCatEntitlementSource;\n",
      'tests/app.test.ts': 'monetization.restorePurchases();\n',
    };
    const r = await bum(project(files), 'audit', '--format', 'json', '--no-save');
    const ids = r.json().findings.map((f: { id: string; file?: string; line?: number }) => `${f.id}:${f.file ?? ''}:${f.line ?? ''}`);
    expect(ids).toEqual(expect.arrayContaining(['UM013:src/app.ts:1', 'UM014:monetization.config.json:']));
    const fixed = await bum(project({
      ...files,
      'monetization.config.json': JSON.stringify(getPreset('ai-service')),
      'src/settings.ts': 'export const onRestore = () => monetization.restorePurchases();\n',
    }), 'audit', '--format', 'json', '--no-save');
    expect(fixed.json().findings.map((f: { id: string }) => f.id)).not.toEqual(expect.arrayContaining(['UM013']));
    expect(fixed.json().findings.map((f: { id: string }) => f.id)).not.toContain('UM014');
  });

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

  it('flags direct web ad calls (AdSense H5, GPT) in app code but not in adapters (Phase 6)', async () => {
    const dir = project({
      'package.json': pkg({}),
      'index.html': '<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-0000000000000000"></script>',
      'src/game.ts': 'export function levelEnd() { adBreak({ type: "next", name: "level" }); }\n',
      'src/banner.ts': 'export const show = () => (window.adsbygoogle = window.adsbygoogle || []).push({});\n',
      'src/gpt.ts': 'export const s = () => googletag.display("slot");\n',
      'src/providers/adsense.ts': 'export const run = () => adBreak({ type: "reward", name: "r" });\n',
    });
    const r = await bum(dir, 'audit', '--format', 'json', '--no-save');
    const ids = r.json().findings.map((f: { id: string; file?: string }) => `${f.id}:${f.file ?? ''}`);
    expect(ids).toEqual(expect.arrayContaining(['UM001:src/game.ts', 'UM001:src/banner.ts', 'UM001:src/gpt.ts']));
    expect(ids).not.toContain('UM001:src/providers/adsense.ts');
    expect((await bum(dir, 'detect', '--format', 'json', '--no-save')).json().data.adSdks).toContain('AdSense (web)');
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
    expect((await bum(dir, 'integrate', '--preset', 'x')).code).toBe(EXIT.ERROR);
    expect((await bum(project({ 'package.json': pkg({}), 'package-lock.json': '' }), 'integrate', '--no-save', '--format', 'json')).json().summary.preset).toBe('utility-app');
  });
});

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=bum-test', '-c', 'user.email=bum-test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, stdio: 'pipe' }).toString();
function gitProject(files: Record<string, string>): string {
  const dir = project(files);
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

const capacitorReactApp = {
  'package.json': JSON.stringify({ name: 'cap-game', dependencies: { react: '19', 'react-dom': '19', '@capacitor/core': '8', '@capacitor-community/admob': '9', phaser: '3' } }, null, 2) + '\n',
  'tsconfig.json': '{}\n',
  'src/main.tsx': "import { createRoot } from 'react-dom/client';\nimport { App } from './App';\n\ncreateRoot(document.getElementById('root')!).render(<App />);\n",
  'src/App.tsx': 'export function App() { return null; }\n',
  '.gitignore': 'reports/\n',
};

describe('bum integrate --apply', () => {
  it('refuses outside git or with uncommitted changes, and changes nothing', async () => {
    const plain = project(capacitorReactApp);
    const r = await bum(plain, 'integrate', '--apply', '--no-save');
    expect(r.code).toBe(EXIT.VIOLATION);
    expect(r.stderr).toMatch(/not a git repository/);
    expect(existsSync(join(plain, 'src/monetization.provider.ts'))).toBe(false);

    const dirty = gitProject(capacitorReactApp);
    writeFileSync(join(dirty, 'src/App.tsx'), 'export function App() { return 1; }\n');
    const d = await bum(dirty, 'integrate', '--apply', '--no-save');
    expect(d.code).toBe(EXIT.VIOLATION);
    expect(d.stderr).toMatch(/uncommitted changes/);
    expect(existsSync(join(dirty, 'monetization.config.json'))).toBe(false);
  });

  it('dry run shows the diff without writing; --apply writes exactly that, and is idempotent', async () => {
    const dir = gitProject(capacitorReactApp);
    const dry = await bum(dir, 'integrate', '--no-save');
    expect(dry.code).toBe(EXIT.OK);
    expect(dry.stdout).toMatch(/No files were changed/);
    expect(dry.stdout).toMatch(/\+\+\+ b\/src\/monetization\.provider\.ts/);
    expect(dry.stdout).toMatch(/-createRoot\(document\.getElementById\('root'\)!\)\.render\(<App \/>\);/);
    expect(git(dir, 'status', '--porcelain')).toBe('');

    const r = await bum(dir, 'integrate', '--apply', '--format', 'json');
    expect(r.code).toBe(EXIT.OK);
    const rep = r.json();
    expect(reportSchema(rep)).toBe(true);
    expect(rep.summary).toMatchObject({ applied: true, provider: 'admob', fileChanges: 4 });
    const provider = readFileSync(join(dir, 'src/monetization.provider.ts'), 'utf8');
    expect(provider).toMatch(/createAdMobProvider\(\{ plugin: AdMob, platform \}\)/);
    expect(provider).toMatch(/testMode: true/);
    expect(provider).not.toMatch(/ca-app-pub-/);
    expect(readFileSync(join(dir, 'src/main.tsx'), 'utf8')).toMatch(/<MonetizationProvider monetization=\{monetization\}><App \/><\/MonetizationProvider>/);
    const pkgJson = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    expect(pkgJson.dependencies).toMatchObject({ '@brilliance/monetization': `^${pkgVersion('core')}`, '@brilliance/monetization-react': `^${pkgVersion('react')}`, '@brilliance/monetization-adapter-admob': `^${pkgVersion('adapter-admob')}`, phaser: '3' });
    expect(JSON.parse(readFileSync(join(dir, 'monetization.config.json'), 'utf8')).enabled).toBe(true);

    // The generated wiring is adapter-layer code: the audit does not flag it as a bypass.
    const audited = await bum(dir, 'audit', '--no-save', '--format', 'json');
    expect(audited.json().findings.filter((f: { id: string }) => f.id === 'UM001' || f.id === 'UM012')).toEqual([]);

    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'integrate');
    const again = await bum(dir, 'integrate', '--apply', '--no-save', '--format', 'json');
    expect(again.json().summary.fileChanges).toBe(0);
  });

  it('uses the mock provider without AdMob and leaves a manual step when the root cannot be wrapped safely', async () => {
    const dir = gitProject({ 'package.json': pkg({ dependencies: { react: '19' } }), 'src/main.jsx': 'render(<App />); render(<App />);\n', '.gitignore': 'reports/\n' });
    const r = await bum(dir, 'integrate', '--apply', '--format', 'json');
    expect(r.json().summary).toMatchObject({ provider: 'mock', fileChanges: 3 });
    expect(readFileSync(join(dir, 'src/monetization.provider.js'), 'utf8')).toMatch(/createMockProvider\(\)/);
    expect(r.json().data.manualSteps.join('\n')).toMatch(/could not find exactly one <App \/>/);
  });
});

describe('bum migrate', () => {
  it('plans a replacement for every direct ad-SDK use and changes nothing', async () => {
    const ads = "import { AdMob } from '@capacitor-community/admob';\nexport async function between() {\n  await AdMob.showInterstitial();\n}\nexport const reward = () => AdMob.showRewardVideoAd();\n";
    const dir = project({ 'package.json': pkg({ dependencies: { '@capacitor-community/admob': '9' } }), 'src/ads.ts': ads, 'src/adapters/admob.ts': "import { AdMob } from '@capacitor-community/admob';\nAdMob.showInterstitial();\n" });
    const r = await bum(dir, 'migrate', '--format', 'json');
    expect(r.code).toBe(EXIT.OK);
    const rep = r.json();
    expect(reportSchema(rep)).toBe(true);
    expect(rep.status).toBe('warning');
    const sites = rep.data.sites as { file: string; line: number; kind: string; replacement: string }[];
    expect(sites.every((s) => s.file === 'src/ads.ts')).toBe(true);
    expect(sites.map((s) => s.kind).sort()).toEqual(['import', 'show', 'show']);
    expect(sites.map((s) => s.line)).toEqual([1, 3, 5]);
    expect(sites[2]!.replacement).toMatch(/showRewarded/);
    expect(sites.find((s) => s.kind === 'show')!.replacement).toMatch(/showInterstitial/);
    expect(readFileSync(join(dir, 'src/ads.ts'), 'utf8')).toBe(ads);
    expect(existsSync(join(dir, 'reports/migration-plan.md'))).toBe(true);
    expect((await bum(project({ 'package.json': pkg({}) }), 'migrate', '--no-save', '--format', 'json')).json().status).toBe('pass');
  });

  it('--apply marks every site with a TODO, never rewrites the call, and is idempotent', async () => {
    const ads = "import { AdMob } from '@capacitor-community/admob';\nexport async function between() {\n  await AdMob.showInterstitial();\n}\nexport const banner = () => AdMob.showBanner({ adId: 'x' });\n";
    const files = { 'package.json': pkg({ dependencies: { '@capacitor-community/admob': '9' } }), 'src/ads.ts': ads, '.gitignore': 'reports/\n' };

    const dirty = project(files);
    const refused = await bum(dirty, 'migrate', '--apply');
    expect(refused.code).toBe(EXIT.VIOLATION);
    expect(refused.stderr).toMatch(/refused: not a git repository/);
    expect(readFileSync(join(dirty, 'src/ads.ts'), 'utf8')).toBe(ads);

    const dir = gitProject(files);
    const r = await bum(dir, 'migrate', '--apply', '--format', 'json');
    expect(r.code).toBe(EXIT.OK);
    const rep = r.json();
    expect(reportSchema(rep)).toBe(true);
    expect(rep.summary).toMatchObject({ filesChanged: 1, alreadyAnnotated: 0 });
    expect(rep.summary.annotated).toBe(rep.summary.sites);
    expect(rep.data.filesChanged).toEqual(['src/ads.ts']);
    const after = readFileSync(join(dir, 'src/ads.ts'), 'utf8');
    const lines = after.split('\n');
    // Original lines are all still there, unchanged; only comments were added.
    expect(lines.filter((l) => !l.includes('TODO(bum-migrate UM001)')).join('\n')).toBe(ads);
    const i = lines.indexOf('  await AdMob.showInterstitial();');
    expect(lines[i - 1]).toMatch(/^ {2}\/\/ TODO\(bum-migrate UM001\): await monetization\.showInterstitial/);
    expect(after).toMatch(/TODO\(bum-migrate UM001\): await monetization\.showBanner/);
    // The markers do not hide the bypass: the audit still reports it until it is migrated.
    expect((await bum(dir, 'audit', '--no-save', '--format', 'json')).json().findings.some((f: { id: string }) => f.id === 'UM001')).toBe(true);

    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'marked');
    const again = await bum(dir, 'migrate', '--apply', '--no-save', '--format', 'json');
    expect(again.json().summary).toMatchObject({ annotated: 0, filesChanged: 0 });
    expect(again.json().summary.alreadyAnnotated).toBe(rep.summary.sites);
    expect(readFileSync(join(dir, 'src/ads.ts'), 'utf8')).toBe(after);
  });
});

describe('bum test (device checklist)', () => {
  it('reports missing evidence (exit 3) until a person records results', async () => {
    const dir = project({ 'package.json': pkg({}), 'android/app/src/main/AndroidManifest.xml': '<manifest/>' });
    const r = await bum(dir, 'test', '--format', 'json');
    expect(r.code).toBe(EXIT.MISSING_EVIDENCE);
    const rep = r.json();
    expect(reportSchema(rep)).toBe(true);
    expect(rep.status).toBe('unknown');
    expect(rep.summary).toMatchObject({ platforms: 'android', pass: 0, fail: 0 });
    expect(rep.data.items.every((i: { platform: string }) => i.platform === 'android')).toBe(true);

    const checks = rep.data.items.map((i: { id: string }) => i.id) as string[];
    for (const id of checks) expect((await bum(dir, 'test', '--record', id, '--platform', 'android', '--result', 'pass', '--by', 'QA')).code).toBe(EXIT.OK);
    expect((await bum(dir, 'test', '--no-save')).code).toBe(EXIT.OK);

    const rec = await bum(dir, 'test', '--record', 'DEV-004', '--platform', 'android', '--result', 'fail', '--by', 'QA', '--notes', 'reward granted twice after rotation', '--format', 'json');
    expect(rec.json().recorded).toMatchObject({ id: 'DEV-004', result: 'fail', verifiedBy: 'QA' });
    const failed = await bum(dir, 'test', '--no-save', '--format', 'json');
    expect(failed.code).toBe(EXIT.VIOLATION);
    expect(failed.json().findings[0]).toMatchObject({ id: 'DEV-004', severity: 'error' });
  });

  it('validates recording input and handles projects without native platforms', async () => {
    const dir = project({ 'package.json': pkg({}) });
    expect((await bum(dir, 'test')).code).toBe(EXIT.MISSING_EVIDENCE);
    expect((await bum(dir, 'test', '--platform', 'ios', '--no-save', '--format', 'json')).json().summary.platforms).toBe('ios');
    expect((await bum(dir, 'test', '--platform', 'windows')).code).toBe(EXIT.ERROR);
    expect((await bum(dir, 'test', '--record', 'IAP-002', '--platform', 'web', '--result', 'pass', '--by', 'QA')).code).toBe(EXIT.ERROR); // store checks are not web checks
    expect((await bum(dir, 'test', '--record', 'WEB-IAP-002', '--platform', 'ios', '--result', 'pass', '--by', 'QA')).code).toBe(EXIT.ERROR);
    expect((await bum(dir, 'test', '--record', 'WEB-CMP-001', '--platform', 'android', '--result', 'pass', '--by', 'QA')).code).toBe(EXIT.ERROR); // CMP checks are web checks
    expect((await bum(dir, 'test', '--record', 'DEV-999', '--platform', 'ios', '--result', 'pass', '--by', 'QA')).code).toBe(EXIT.ERROR);
    expect((await bum(dir, 'test', '--record', 'DEV-009', '--platform', 'ios', '--result', 'pass', '--by', 'QA')).code).toBe(EXIT.ERROR);
    expect((await bum(dir, 'test', '--record', 'DEV-001', '--platform', 'ios', '--result', 'ok', '--by', 'QA')).code).toBe(EXIT.ERROR);
    expect((await bum(dir, 'test', '--record', 'DEV-001', '--platform', 'ios', '--result', 'pass')).code).toBe(EXIT.ERROR);
    expect((await bum(dir, 'test', '--record', 'DEV-001', '--platform', 'ios', '--result', 'pass', '--by', 'qa@example.invalid')).code).toBe(EXIT.ERROR);
    expect(existsSync(join(dir, 'monetization.device-evidence.json'))).toBe(false);
    expect((await bum(dir, 'test', '--list')).stdout).toMatch(/DEV-008/);
    const list = JSON.parse((await bum(dir, 'test', '--list', '--format', 'json')).stdout) as { id: string; platforms: string[] }[];
    expect(list).toHaveLength(34);
    expect(list.filter((i) => i.id.startsWith('IAP-')).map((i) => i.id)).toEqual(['IAP-001', 'IAP-002', 'IAP-003', 'IAP-004', 'IAP-005', 'IAP-006', 'IAP-007', 'IAP-008', 'IAP-009', 'IAP-010', 'IAP-011']);
    expect(list.find((i) => i.id === 'DEV-012')).toMatchObject({ platforms: ['android', 'ios'] });
    expect(list.filter((i) => i.platforms.includes('web')).map((i) => i.id)).toEqual(['WEB-IAP-001', 'WEB-IAP-002', 'WEB-IAP-003', 'WEB-IAP-004', 'WEB-CMP-001', 'WEB-CMP-002', 'WEB-CMP-003', 'WEB-CMP-004', 'WEB-CMP-005', 'WEB-CMP-006', 'WEB-CMP-007']);
    expect(list.filter((i) => i.id.startsWith('WEB-')).every((i) => i.platforms.length === 1)).toBe(true);
    writeFileSync(join(dir, 'monetization.device-evidence.json'), '{"entries": 3}');
    expect((await bum(dir, 'test', '--platform', 'ios')).code).toBe(EXIT.ERROR);
  });
});

describe('bum remote-config', () => {
  it('writes a Firebase Remote Config template whose defaults reproduce the config', async () => {
    const { parseRemoteValues, resolveConfig } = await import('@brilliance/monetization-config-schema');
    const dir = project({ 'monetization.config.json': validConfig });
    const r = await bum(dir, 'remote-config');
    expect(r.code).toBe(EXIT.OK);
    expect(r.stdout).toMatch(/Wrote remoteconfig\.template\.json: 18 parameters/);
    const tpl = JSON.parse(readFileSync(join(dir, 'remoteconfig.template.json'), 'utf8'));
    const params = tpl.parameterGroups.universal_monetization.parameters as Record<string, { defaultValue: { value: string }; valueType: string }>;
    expect(params['monetization_kill_switch']).toMatchObject({ defaultValue: { value: 'false' }, valueType: 'BOOLEAN' });
    expect(params['interstitial_max_per_day']!.valueType).toBe('NUMBER');
    const values = Object.fromEntries(Object.entries(params).map(([k, p]) => [k, p.defaultValue.value]));
    expect(parseRemoteValues(values).errors).toEqual([]);
    expect(resolveConfig({ config: getPreset('casual-game'), remote: values }).config).toEqual(resolveConfig({ config: getPreset('casual-game') }).config);

    const json = await bum(dir, 'remote-config', '--no-save', '--format', 'json', '--out-file', 'other.json');
    expect(json.json().parameterGroups.universal_monetization.parameters.rewarded_enabled.defaultValue.value).toBe('true');
    expect(existsSync(join(dir, 'other.json'))).toBe(false);
  });

  it('needs a valid config', async () => {
    expect((await bum(project({}), 'remote-config')).code).toBe(EXIT.MISSING_EVIDENCE);
    expect((await bum(project({ 'monetization.config.json': '{' }), 'remote-config')).code).toBe(EXIT.VIOLATION);
    expect((await bum(project({ 'monetization.config.json': JSON.stringify({ enabled: 'yes' }) }), 'remote-config')).code).toBe(EXIT.VIOLATION);
  });
});

describe('bum report (Phase 4)', async () => {
  const { admobNetworkReport, bigQueryRows, costOptimizerReport } = await import('../fixtures/revenue.js');

  it('combines an AdMob export with a cost-optimizer report, including its savings', async () => {
    const dir = project({ 'admob.json': JSON.stringify(admobNetworkReport(30)), '.cost/reports/latest.json': costOptimizerReport(100, 80) });
    const r = await bum(dir, 'report', '--revenue-file', 'admob.json');
    expect(r.code).toBe(EXIT.OK);
    expect(r.stdout).toMatch(/Cost recovery: 120% \(target 130%\) — on_target_band/);
    expect(r.stdout).toMatch(/With cost-optimizer savings \(80 USD\): 150% — above_target/);
    const rep = JSON.parse(readFileSync(join(dir, 'reports/revenue-report.json'), 'utf8'));
    expect(reportSchema(rep)).toBe(true);
    expect(rep.reportType).toBe('monetization-revenue-report');
    expect(rep.summary).toMatchObject({ currency: 'USD', monthlyNetRevenue: 120, monthlyAdRevenue: 120, revenueSource: 'admob-network-report', revenueBasis: 'estimated', monthlyCost: 100, costBasis: 'measured', ratio: 120, ratioWithCostSavings: 150 });
    expect(rep.data.revenue.byFormat.map((f: { format: string }) => f.format)).toEqual(['rewarded', 'interstitial']);
    expect(rep.limitations.join(' ')).toMatch(/no AdMob, Firebase or BigQuery API was called/);
    expect(rep.limitations.join(' ')).toMatch(/estimates/);
    expect(readFileSync(join(dir, 'reports/revenue-report.md'), 'utf8')).toMatch(/\| rewarded \| 90 \|/);
  });

  it('reads BigQuery rows, adds IAP, extrapolates short ranges and recommends from metrics', async () => {
    const dir = project({ 'bq.json': JSON.stringify(bigQueryRows), 'metrics.json': JSON.stringify({ last7d: { days: 7, impressions: 2000 }, last30d: { days: 30, impressions: 9000 } }) });
    const r = await bum(dir, 'report', '--revenue-file', 'bq.json', '--iap-revenue', '40', '--cost', '50', '--currency', 'USD', '--metrics', 'metrics.json', '--format', 'json', '--no-save');
    const rep = r.json();
    expect(reportSchema(rep)).toBe(true);
    expect(rep.summary).toMatchObject({ monthlyAdRevenue: 60, monthlyIapRevenue: 40, monthlyNetRevenue: 100, ratio: 200, ratioWithCostSavings: null });
    expect(rep.data.recommendations[0].action).toBe('reduce_forced_ad_frequency');
    expect(rep.limitations.join(' ')).toMatch(/extrapolated/);
    expect(existsSync(join(dir, 'reports'))).toBe(false);
  });

  it('accepts a manual figure; marks below break-even as a warning', async () => {
    const r = await bum(project({}), 'report', '--revenue', '40', '--cost', '100', '--format', 'json', '--no-save');
    expect(r.json()).toMatchObject({ status: 'warning', summary: { revenueSource: 'manual', revenueBasis: 'assumed', ratio: 40, currency: 'KRW' } });
    expect((await bum(project({}), 'report', '--revenue', '40', '--cost', '100', '--format', 'md', '--no-save')).stdout).toMatch(/# Revenue & operating cost report/);
  });

  it('exits 3 without revenue, cost or matching currency; exits 2 on bad input', async () => {
    const admob = JSON.stringify(admobNetworkReport(3));
    expect((await bum(project({}), 'report', '--cost', '1')).code).toBe(EXIT.MISSING_EVIDENCE);
    expect((await bum(project({}), 'report', '--revenue', '1')).code).toBe(EXIT.MISSING_EVIDENCE);
    expect((await bum(project({}), 'report', '--revenue-file', 'none.json', '--cost', '1')).code).toBe(EXIT.MISSING_EVIDENCE);
    expect((await bum(project({ 'x.json': '{"a":1}' }), 'report', '--revenue-file', 'x.json', '--cost', '1')).code).toBe(EXIT.MISSING_EVIDENCE);
    expect((await bum(project({ 'x.json': '[]' }), 'report', '--revenue-file', 'x.json', '--cost', '1')).code).toBe(EXIT.MISSING_EVIDENCE);
    const krw = await bum(project({ 'a.json': admob, '.cost/reports/latest.json': costOptimizerReport(100, null, 'KRW') }), 'report', '--revenue-file', 'a.json');
    expect(krw.code).toBe(EXIT.MISSING_EVIDENCE);
    expect(krw.stderr).toMatch(/no currency conversion/);
    expect((await bum(project({ '.cost/reports/latest.json': '{"tool":{}}' }), 'report', '--revenue', '1')).code).toBe(EXIT.MISSING_EVIDENCE);
    expect((await bum(project({}), 'report', '--revenue', '1', '--cost', '1', '--metrics', 'no.json')).code).toBe(EXIT.MISSING_EVIDENCE);
    expect((await bum(project({}), 'report', '--revenue', 'x', '--cost', '1')).code).toBe(EXIT.ERROR);
  });

  it('prints BigQuery SQL without running anything', async () => {
    const r = await bum(project({}), 'report', '--print-sql', '--dataset', 'my-project.analytics_1', '--from', '2026-11-01', '--to', '2026-11-30');
    expect(r.code).toBe(EXIT.OK);
    expect(r.stdout).toMatch(/event_name = 'ad_impression'/);
    expect((await bum(project({}), 'report', '--print-sql', '--dataset', 'my-project.analytics_1', '--from', '2026-11-01', '--to', '2026-11-30', '--format', 'json')).json().sql).toMatch(/SELECT/);
    expect((await bum(project({}), 'report', '--print-sql', '--dataset', 'bad;', '--from', '2026-11-01', '--to', '2026-11-30')).code).toBe(EXIT.ERROR);
    expect((await bum(project({}), 'report', '--print-sql')).code).toBe(EXIT.ERROR);
  });
});

describe('bum optimize (Phase 4)', () => {
  const metrics = (o: Record<string, unknown> = {}) => JSON.stringify({ last7d: { days: 7, impressions: 2000, ...o }, last30d: { days: 30, impressions: 9000 } });
  const gameConfig = JSON.stringify({ ...getPreset('casual-game'), formats: { ...getPreset('casual-game').formats, interstitial: true } });

  async function withReport(revenue: string, cost: string, files: Record<string, string>) {
    const dir = project({ 'monetization.config.json': gameConfig, ...files });
    expect((await bum(dir, 'report', '--revenue', revenue, '--cost', cost)).code).toBe(EXIT.OK);
    return dir;
  }

  it('proposes only reductions above target and writes a reviewable template', async () => {
    const dir = await withReport('300', '100', { 'metrics.json': metrics() });
    const r = await bum(dir, 'optimize', '--metrics', 'metrics.json', '--template-out', 'remoteconfig.proposal.json');
    expect(r.code).toBe(EXIT.OK);
    const rep = JSON.parse(readFileSync(join(dir, 'reports/optimization-proposal.json'), 'utf8'));
    expect(reportSchema(rep)).toBe(true);
    expect(rep.reportType).toBe('monetization-optimization');
    expect(rep.summary).toMatchObject({ applied: false, approvalsRequired: 0 });
    const cfg = getPreset('casual-game').frequency;
    const byKey = Object.fromEntries(rep.data.changes.map((c: { key: string; from: string; to: string }) => [c.key, c]));
    expect(Number(byKey.interstitial_max_per_day.to)).toBeLessThan(cfg.maxInterstitialPerDay);
    expect(Number(byKey.interstitial_cooldown_seconds.to)).toBeGreaterThan(cfg.interstitialCooldownSeconds);
    const tpl = JSON.parse(readFileSync(join(dir, 'remoteconfig.proposal.json'), 'utf8'));
    expect(tpl.parameterGroups.universal_monetization.parameters.interstitial_max_per_day.defaultValue.value).toBe(byKey.interstitial_max_per_day.to);
    // The config file itself is never touched.
    expect(readFileSync(join(dir, 'monetization.config.json'), 'utf8')).toBe(gameConfig);
  });

  it('never proposes more ads below break-even: approval item only', async () => {
    const dir = await withReport('50', '100', { 'metrics.json': metrics() });
    const r = await bum(dir, 'optimize', '--metrics', 'metrics.json', '--format', 'json', '--no-save');
    expect(r.json()).toMatchObject({ status: 'warning', summary: { remoteChanges: 0, approvalsRequired: 1 }, data: { approvals: [{ action: 'review_cost_and_monetization' }] } });
    expect((await bum(dir, 'optimize', '--metrics', 'metrics.json', '--no-save')).stdout).toMatch(/Needs approval/);
  });

  it('lists provider and placement problems as manual actions', async () => {
    const dir = await withReport('120', '100', { 'metrics.json': metrics({ sdkErrorRate: 20, complaintsByPlacement: { level_end: 3 } }) });
    const r = await bum(dir, 'optimize', '--metrics', 'metrics.json', '--no-save');
    expect(r.stdout).toMatch(/Manual: suspend_provider/);
    expect(r.stdout).toMatch(/Manual: disable_placement \[level_end\]/);
    expect(r.stdout).toMatch(/No Remote Config change proposed/);
    expect((await bum(dir, 'optimize', '--metrics', 'metrics.json', '--format', 'md', '--no-save')).stdout).toMatch(/not applied/);
  });

  it('turns interstitials off when there is no cost to recover', async () => {
    const dir = await withReport('10', '0', { 'metrics.json': metrics() });
    const r = await bum(dir, 'optimize', '--metrics', 'metrics.json', '--format', 'json', '--no-save');
    expect(r.json().data.changes).toEqual([expect.objectContaining({ key: 'interstitial_enabled', from: 'true', to: 'false', action: 'disable_forced_ads' })]);
  });

  it('keeps the policy with insufficient data or interstitials already off', async () => {
    const dir = await withReport('300', '100', { 'metrics.json': JSON.stringify({ last7d: { days: 3, impressions: 10 }, last30d: { days: 3, impressions: 10 } }) });
    expect((await bum(dir, 'optimize', '--metrics', 'metrics.json', '--format', 'json', '--no-save')).json().data.changes).toEqual([]);
    const off = project({ 'monetization.config.json': validConfig, 'metrics.json': metrics() });
    await bum(off, 'report', '--revenue', '300', '--cost', '100');
    expect((await bum(off, 'optimize', '--metrics', 'metrics.json', '--format', 'json', '--no-save')).json().data.changes).toEqual([]);
  });

  it('needs a revenue report, metrics and a valid config', async () => {
    expect((await bum(project({}), 'optimize', '--metrics', 'm.json')).code).toBe(EXIT.MISSING_EVIDENCE);
    expect((await bum(project({ 'reports/revenue-report.json': '{"reportType":"monetization-audit"}' }), 'optimize', '--metrics', 'm.json')).code).toBe(EXIT.MISSING_EVIDENCE);
    const dir = await withReport('300', '100', {});
    expect((await bum(dir, 'optimize')).code).toBe(EXIT.MISSING_EVIDENCE);
    expect((await bum(dir, 'optimize', '--metrics', 'missing.json')).code).toBe(EXIT.MISSING_EVIDENCE);
    writeFileSync(join(dir, 'm.json'), metrics());
    expect((await bum(dir, 'optimize', '--metrics', 'm.json', '--config', 'nope.json')).code).toBe(EXIT.MISSING_EVIDENCE);
    writeFileSync(join(dir, 'bad.json'), JSON.stringify({ enabled: 'yes' }));
    expect((await bum(dir, 'optimize', '--metrics', 'm.json', '--config', 'bad.json')).code).toBe(EXIT.VIOLATION);
    writeFileSync(join(dir, 'broken.json'), '{');
    expect((await bum(dir, 'optimize', '--metrics', 'm.json', '--config', 'broken.json')).code).toBe(EXIT.VIOLATION);
  });
});

describe('bum update (Phase 5)', async () => {
  const { PACKAGE_VERSIONS, TOOL_VERSION } = await import('../../packages/cli/src/version.generated.js');
  const nm = (name: string, version: string) => ({ [`node_modules/${name}/package.json`]: JSON.stringify({ name, version }) });

  it('reports an up-to-date project', async () => {
    const dir = project({
      'package.json': pkg({ dependencies: { '@brilliance/monetization': `^${TOOL_VERSION}`, react: '^19.0.0' } }),
      ...nm('@brilliance/monetization', PACKAGE_VERSIONS['@brilliance/monetization']!),
      'monetization.config.json': validConfig,
    });
    const r = await bum(dir, 'update');
    expect(r.code).toBe(EXIT.OK);
    expect(r.stdout).toMatch(/Up to date with this CLI/);
    const rep = JSON.parse(readFileSync(join(dir, 'reports/update-check.json'), 'utf8'));
    expect(reportSchema(rep)).toBe(true);
    expect(rep).toMatchObject({ reportType: 'monetization-update', status: 'pass', summary: { packages: 1, configStatus: 'current', remoteTemplate: 'not found' } });
  });

  it('flags older, newer and mixed packages without installing anything', async () => {
    const dir = project({
      'package.json': pkg({ dependencies: { '@brilliance/monetization': '^0.0.9', '@brilliance/monetization-react': '^9.0.0' }, devDependencies: { '@brilliance/monetization-cli': 'workspace:*' } }),
      ...nm('@brilliance/monetization', '0.0.9'),
    });
    const r = await bum(dir, 'update', '--format', 'json', '--no-save');
    const rep = r.json();
    expect(reportSchema(rep)).toBe(true);
    expect(rep.findings.map((f: { id: string }) => f.id)).toEqual(['UPD-001', 'UPD-002', 'UPD-003']);
    expect(rep.data.packages.map((p: { state: string }) => p.state)).toEqual(['older', 'unknown', 'newer']);
    expect(rep.findings[0].remediation).toMatch(new RegExp(`@brilliance/monetization@\\^${PACKAGE_VERSIONS['@brilliance/monetization']!.replaceAll('.', '\\.')}`));
    expect(existsSync(join(dir, 'node_modules/@brilliance/monetization-react'))).toBe(false);
  });

  it('migrates the config only with --apply', async () => {
    const { schemaVersion: _v, ...noVersion } = getPreset('casual-game');
    const dir = project({ 'monetization.config.json': JSON.stringify(noVersion) });
    const dry = await bum(dir, 'update', '--no-save');
    expect(dry.stdout).toMatch(/UPD-004/);
    expect(JSON.parse(readFileSync(join(dir, 'monetization.config.json'), 'utf8')).schemaVersion).toBeUndefined();
    const r = await bum(dir, 'update', '--apply', '--format', 'json', '--no-save');
    expect(r.json().summary).toMatchObject({ configStatus: 'migrated (applied)', configApplied: true });
    expect(JSON.parse(readFileSync(join(dir, 'monetization.config.json'), 'utf8')).schemaVersion).toBe('1.0.0');
    expect((await bum(dir, 'validate')).code).toBe(EXIT.OK);
  });

  it('fails on a config from a newer schema and leaves it untouched', async () => {
    const newer = JSON.stringify({ ...getPreset('casual-game'), schemaVersion: '2.0.0' });
    const dir = project({ 'monetization.config.json': newer });
    const r = await bum(dir, 'update', '--apply', '--no-save');
    expect(r.code).toBe(EXIT.VIOLATION);
    expect(r.stdout).toMatch(/UPD-005/);
    expect(readFileSync(join(dir, 'monetization.config.json'), 'utf8')).toBe(newer);
    expect((await bum(project({ 'package.json': pkg({}), 'monetization.config.json': '{' }), 'update', '--no-save')).code).toBe(EXIT.VIOLATION);
  });

  it('checks the Remote Config template against the current keys', async () => {
    const dir = project({ 'monetization.config.json': validConfig });
    await bum(dir, 'remote-config');
    expect((await bum(dir, 'update', '--format', 'json', '--no-save')).json().summary.remoteTemplate).toBe('current');
    const tpl = JSON.parse(readFileSync(join(dir, 'remoteconfig.template.json'), 'utf8'));
    delete tpl.parameterGroups.universal_monetization.parameters.monetization_kill_switch;
    tpl.parameterGroups.universal_monetization.parameters.old_key = {};
    writeFileSync(join(dir, 'remoteconfig.template.json'), JSON.stringify(tpl));
    const r = await bum(dir, 'update', '--format', 'md', '--no-save');
    expect(r.stdout).toMatch(/UPD-006/);
    expect(r.stdout).toMatch(/missing monetization_kill_switch; unknown old_key/);
    writeFileSync(join(dir, 'remoteconfig.template.json'), '{}');
    expect((await bum(dir, 'update', '--format', 'json', '--no-save')).json().data.remoteTemplate.missingKeys).toHaveLength(18);
  });

  it('exits 3 with nothing to check', async () => {
    expect((await bum(project({}), 'update')).code).toBe(EXIT.MISSING_EVIDENCE);
  });
});

describe('bum economics (Phase 11)', () => {
  const keys = ['totalUsers', 'dau', 'wau', 'mau', 'newUsers', 'reportsReceived', 'reportsOpen', 'errors', 'aiCalls', 'estimatedCostUsd', 'revenueUsd'];
  const apppilot = (v: Record<string, number | null>) => JSON.stringify({ appId: 'demo', snapshot: { appId: 'demo', asOf: '2026-12-01T00:00:00Z', values: { ...Object.fromEntries(keys.map((k) => [k, null])), ...v } } });
  const aiConfig = JSON.stringify(getPreset('ai-service'));
  const bco = JSON.stringify({
    schemaVersion: '1.0.0', tool: { name: 'brilliance-cost-optimizer', version: '1.0.0' }, cost: { currency: 'USD', basis: 'assumed', monthlyCurrent: 9 },
    simulation: { basis: 'assumed', isFixturePricing: false, currency: 'USD', scenarios: [{ dau: 100, levels: { base: { current: { lines: [] } } } }, { dau: 300, levels: { base: { current: { lines: [
      { label: 'chat (input tokens)', priceRef: 'p/api/m/input-token', cost: 40, status: 'priced' },
      { label: 'chat (output tokens)', priceRef: 'p/api/m/output-token', cost: 80, status: 'priced' },
      { label: 'hosting', priceRef: 'p/run//vcpu', cost: 20, status: 'priced' },
    ] } } } }] },
  });

  it('combines AppPilot metrics, a cost-optimizer simulation, tiers and the ai config', async () => {
    const dir = project({
      'monetization.config.json': aiConfig,
      'apppilot.json': apppilot({ mau: 1000, dau: 300, aiCalls: 40_000, revenueUsd: 500, estimatedCostUsd: 999 }),
      '.cost/reports/latest.json': bco,
      'tiers.json': JSON.stringify([{ id: 'free', users: 900, monthlyNetRevenue: 60, monthlyUnits: 20_000 }, { id: 'plus', users: 100, monthlyNetRevenue: 40, monthlyUnits: 20_000 }]),
    });
    const r = await bum(dir, 'economics', '--apppilot', 'apppilot.json', '--ad-revenue', '60', '--subscription-revenue', '240', '--cost-report', '.cost/reports/latest.json', '--tiers', 'tiers.json');
    expect(r.code).toBe(EXIT.OK);
    expect(r.stdout).toMatch(/Unit economics \(1000 MAU\): ARPU 0\.3 USD · AI cost\/user 0\.12 USD/);
    expect(r.stdout).toMatch(/Free tier "free": max 570 units\/user\/month, worst case 1\.71 USD/);
    expect(r.stdout).toMatch(/reduce_free_quota \[free\]/);
    expect(r.stdout).toMatch(/review_tier_price \[plus\]/);
    const rep = JSON.parse(readFileSync(join(dir, 'reports/unit-economics.json'), 'utf8'));
    expect(reportSchema(rep)).toBe(true);
    expect(rep).toMatchObject({ reportType: 'monetization-unit-economics', status: 'warning', summary: { users: 1000, costSource: 'brilliance-cost-optimizer', costBasis: 'assumed', freeTierCovered: false } });
    expect(rep.data.costOptimizer.lines).toHaveLength(2);
    expect(existsSync(join(dir, 'reports/unit-economics.md'))).toBe(true);
  });

  it('uses AppPilot revenue, cost and calls alone, and passes when covered', async () => {
    const dir = project({ 'apppilot.json': apppilot({ mau: 100, aiCalls: 1000, revenueUsd: 50, estimatedCostUsd: 10 }) });
    const r = await bum(dir, 'economics', '--apppilot', 'apppilot.json', '--format', 'json', '--no-save');
    expect(r.code).toBe(EXIT.OK);
    expect(r.json()).toMatchObject({ status: 'pass', summary: { currency: 'USD', arpu: 0.5, aiCostPerUser: 0.1, revenueSource: 'apppilot', costSource: 'apppilot', costBasis: 'estimated', freeTierCovered: null } });
    expect(r.json().data.result.costPerUnit).toBe(0.01);
    expect(r.json().limitations.join(' ')).toMatch(/no enabled ai section|not found/);
  });

  it('reads ad revenue from an export file and prints markdown', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ date: `2026-11-${String(i + 1).padStart(2, '0')}`, format: 'rewarded', impressions: 100, earnings: 2, currency: 'USD' }));
    const dir = project({ 'rows.json': JSON.stringify({ rows }), 'tiers.json': JSON.stringify([{ id: 'free', users: 10, monthlyNetRevenue: 60 }]) });
    const r = await bum(dir, 'economics', '--users', '10', '--revenue-file', 'rows.json', '--ai-cost', '5', '--tiers', 'tiers.json', '--format', 'md', '--no-save');
    expect(r.code).toBe(EXIT.OK);
    expect(r.stdout).toMatch(/\| free \| 10 \| 6 \| — \| — \|/);
  });

  it('exits 3 on missing or untrustworthy evidence', async () => {
    const dir = project({
      'apppilot.json': apppilot({}), 'bad.json': '{}', '.cost/reports/latest.json': bco, 'tiers.json': '[{"id":1}]',
      'eur.json': JSON.stringify({ rows: [{ date: '2026-11-01', format: 'banner', impressions: 1, earnings: 1, currency: 'EUR' }] }),
    });
    const cases: [string[], RegExp][] = [
      [[], /need --users/],
      [['--apppilot', 'apppilot.json'], /did not collect MAU/],
      [['--apppilot', 'nope.json'], /--apppilot: not found/],
      [['--apppilot', 'bad.json'], /snapshot missing/],
      [['--users', '10'], /need revenue/],
      [['--users', '10', '--revenue-file', 'nope.json'], /--revenue-file: not found/],
      [['--users', '10', '--revenue-file', 'bad.json'], /--revenue-file/],
      [['--users', '10', '--revenue-file', 'eur.json', '--currency', 'USD'], /in EUR but other figures are in USD/],
      [['--users', '10', '--ad-revenue', '5'], /need AI cost/],
      [['--users', '10', '--ad-revenue', '5', '--cost-report', '.cost/reports/latest.json'], /needs --dau/],
      [['--users', '10', '--ad-revenue', '5', '--cost-report', 'nope.json', '--dau', '1'], /--cost-report: not found/],
      [['--users', '10', '--ad-revenue', '5', '--cost-report', '.cost/reports/latest.json', '--dau', '7'], /no scenario for DAU 7/],
      [['--users', '10', '--ad-revenue', '5', '--cost-report', '.cost/reports/latest.json', '--dau', '300', '--currency', 'KRW'], /AI cost is in USD/],
      [['--users', '10', '--ad-revenue', '5', '--ai-cost', '1', '--tiers', 'nope.json'], /--tiers: not found/],
      [['--users', '10', '--ad-revenue', '5', '--ai-cost', '1', '--tiers', 'tiers.json'], /--tiers must be an array/],
    ];
    for (const [args, msg] of cases) {
      const r = await bum(dir, 'economics', ...args, '--no-save');
      expect(r.code, args.join(' ')).toBe(EXIT.MISSING_EVIDENCE);
      expect(r.stderr, args.join(' ')).toMatch(msg);
    }
    const krw = project({ 'apppilot.json': apppilot({ mau: 5, revenueUsd: 1, estimatedCostUsd: 1 }) });
    expect((await bum(krw, 'economics', '--apppilot', 'apppilot.json', '--currency', 'KRW', '--no-save')).stderr).toMatch(/AppPilot revenue is in USD/);
    expect((await bum(krw, 'economics', '--apppilot', 'apppilot.json', '--ad-revenue', '1', '--currency', 'KRW', '--no-save')).stderr).toMatch(/AppPilot cost is in USD/);
    expect((await bum(krw, 'economics', '--users', '-1', '--ad-revenue', '1', '--ai-cost', '1', '--no-save')).code).toBe(EXIT.ERROR);
  });
});

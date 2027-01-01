import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { EXIT, run, type Io } from '@brilliance/monetization-cli';
import { getPreset } from '@brilliance/monetization-config-schema';
import { foldChecks, overallStatus } from '../../packages/cli/src/commands/evidence.js';

const root = join(import.meta.dirname, '..', '..');
const ajv = new Ajv2020({ allErrors: true, strict: false });
(addFormats as unknown as { default: (a: Ajv2020) => void }).default(ajv);
const reportSchema = ajv.compile(JSON.parse(readFileSync(join(root, 'schemas/report.schema.json'), 'utf8')));

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'bum-ev-'));
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(join(dir, p, '..'), { recursive: true });
    writeFileSync(join(dir, p), c);
  }
  return dir;
}

async function bum(cwd: string, ...argv: string[]) {
  let stdout = '';
  let stderr = '';
  const io: Io = { cwd, out: (t) => { stdout += `${t}\n`; }, err: (t) => { stderr += `${t}\n`; }, now: () => new Date('2026-12-30T00:00:00Z') };
  const code = await run(argv, io);
  return { code, stdout, stderr, json: () => JSON.parse(stdout) };
}

const ios = { 'package.json': '{"name":"ev-app","dependencies":{"@capacitor-community/admob":"7.0.0","@revenuecat/purchases-capacitor":"10.0.0"}}', 'ios/App/App/Info.plist': '<plist/>' };
const record = (dir: string, id: string, result: 'pass' | 'fail', notes?: string) =>
  bum(dir, 'test', '--record', id, '--platform', 'ios', '--result', result, '--by', 'QA', '--device', 'iPhone 15, iOS 26', ...(notes ? ['--notes', notes] : []));
const section = (rep: { data: { sections: Array<{ id: string; status: string; mode: string }> } }, id: string) => rep.data.sections.find((s) => s.id === id)!;

describe('bum evidence (BUM-06 handoff)', () => {
  it('nothing recorded: device sections are not-run, the overall result is not a pass (exit 3)', async () => {
    const dir = project(ios);
    const r = await bum(dir, 'evidence', '--format', 'json', '--no-save');
    expect(r.code).toBe(EXIT.MISSING_EVIDENCE);
    const rep = r.json();
    expect(reportSchema(rep)).toBe(true);
    expect(rep.reportType).toBe('monetization-evidence');
    expect(rep.status).toBe('not-run');
    // No monetization.config.json: the policy was not evaluated, which is not a pass.
    expect(section(rep, 'policy')).toMatchObject({ status: 'not-run', mode: 'not-run' });
    for (const id of ['consent', 'entitlement', 'device', 'provider']) expect(section(rep, id)).toMatchObject({ status: 'not-run', mode: 'not-run' });
    expect(section(rep, 'provider')).toMatchObject({ detail: { adSdks: expect.arrayContaining([expect.any(String)]), iapSdks: expect.arrayContaining([expect.any(String)]) } });
  });

  it('no android/ios project and no --platform: device sections stay not-run, not pass', async () => {
    const r = await bum(project({ 'package.json': '{"name":"web"}' }), 'evidence', '--format', 'json', '--no-save');
    expect(r.code).toBe(EXIT.MISSING_EVIDENCE);
    expect(section(r.json(), 'device').status).toBe('not-run');
    expect((await bum(project({}), 'evidence', '--platform', 'windows')).code).toBe(EXIT.ERROR);
  });

  it('a payment sheet is not entitlement evidence: only the recorded entitlement checks count', async () => {
    const dir = project({ ...ios, 'monetization.config.json': JSON.stringify(getPreset('casual-game')) });
    await record(dir, 'IAP-001', 'pass'); // sandbox purchase made, nothing about the entitlement yet
    let rep = (await bum(dir, 'evidence', '--format', 'json', '--no-save')).json();
    expect(section(rep, 'entitlement')).toMatchObject({ status: 'unknown', mode: 'actual' });
    expect(section(rep, 'consent').status).toBe('not-run');

    const list = (await bum(dir, 'test', '--list', '--format', 'json')).json() as Array<{ id: string; platforms: string[] }>;
    for (const c of list.filter((x) => x.platforms.includes('ios'))) await record(dir, c.id, 'pass');
    const r = await bum(dir, 'evidence', '--format', 'json', '--no-save');
    rep = r.json();
    for (const id of ['policy', 'consent', 'entitlement', 'device']) expect(section(rep, id).status).toBe('pass');
    // The provider account is never contacted, so the whole handoff is still not a pass.
    expect(section(rep, 'provider').status).toBe('not-run');
    expect(rep.status).toBe('unknown');
    expect(r.code).toBe(EXIT.MISSING_EVIDENCE);
  });

  it('web purchases (RevenueCat Web Billing): WEB-IAP checks are recorded with --platform web and counted', async () => {
    const webApp = { 'package.json': '{"name":"web-app","dependencies":{"react":"19.0.0","vite":"7.0.0","@revenuecat/purchases-js":"1.85.0"}}', 'monetization.config.json': JSON.stringify(getPreset('casual-game')) };
    const dir = project(webApp);
    const webRecord = (id: string, result: 'pass' | 'fail') => bum(dir, 'test', '--record', id, '--platform', 'web', '--result', result, '--by', 'QA', '--device', 'Chrome 140');
    let r = await bum(dir, 'evidence', '--format', 'json', '--no-save');
    expect(r.code).toBe(EXIT.MISSING_EVIDENCE);
    expect(r.json().data.platforms).toEqual(['web']);
    expect(section(r.json(), 'entitlement')).toMatchObject({ status: 'not-run', mode: 'not-run' });

    // The web sheet alone is not the entitlement.
    expect((await webRecord('WEB-IAP-001', 'pass')).code).toBe(EXIT.OK);
    expect(section((await bum(dir, 'evidence', '--format', 'json', '--no-save')).json(), 'entitlement')).toMatchObject({ status: 'unknown', mode: 'actual' });
    for (const id of ['WEB-IAP-002', 'WEB-IAP-003', 'WEB-IAP-004']) expect((await webRecord(id, 'pass')).code).toBe(EXIT.OK);
    r = await bum(dir, 'evidence', '--format', 'json', '--no-save');
    const rep = r.json();
    expect(reportSchema(rep)).toBe(true);
    for (const id of ['policy', 'entitlement']) expect(section(rep, id).status).toBe('pass');
    // Web consent needs the real-CMP checks: without them consent is not-run and the run is not a pass.
    expect(section(rep, 'consent').status).toBe('not-run');
    expect(section(rep, 'device').status).toBe('unknown');
    expect(rep.data.sections.find((x: { id: string }) => x.id === 'consent').limitations.join(' ')).toMatch(/real CMP \(WEB-CMP-001\.\.007\)/);
    expect(rep.status).toBe('unknown');
    expect(r.code).toBe(EXIT.MISSING_EVIDENCE);
    let t = await bum(dir, 'test', '--format', 'json', '--no-save');
    expect(t.json().summary).toMatchObject({ platforms: 'web', checks: 11, pass: 4 });
    expect(t.code).toBe(EXIT.MISSING_EVIDENCE);

    // Part of the CMP checks is not enough; all seven pass the consent section.
    expect((await webRecord('WEB-CMP-001', 'pass')).code).toBe(EXIT.OK);
    expect(section((await bum(dir, 'evidence', '--format', 'json', '--no-save')).json(), 'consent')).toMatchObject({ status: 'unknown', mode: 'actual' });
    for (const id of ['WEB-CMP-002', 'WEB-CMP-003', 'WEB-CMP-004', 'WEB-CMP-005', 'WEB-CMP-006', 'WEB-CMP-007']) expect((await webRecord(id, 'pass')).code).toBe(EXIT.OK);
    const full = (await bum(dir, 'evidence', '--format', 'json', '--no-save')).json();
    for (const id of ['policy', 'consent', 'entitlement', 'device']) expect(section(full, id).status).toBe('pass');
    t = await bum(dir, 'test', '--format', 'json', '--no-save');
    expect(t.json().summary).toMatchObject({ platforms: 'web', checks: 11, pass: 11 });
    expect(t.code).toBe(EXIT.OK);

    // A real TCData mismatch fails consent.
    await webRecord('WEB-CMP-007', 'fail');
    expect(section((await bum(dir, 'evidence', '--format', 'json', '--no-save')).json(), 'consent').status).toBe('fail');
    await webRecord('WEB-CMP-007', 'pass');

    // A failed web entitlement fails the section.
    await webRecord('WEB-IAP-002', 'fail');
    expect(section((await bum(dir, 'evidence', '--format', 'json', '--no-save')).json(), 'entitlement').status).toBe('fail');
  });

  it('web is evaluated only with web purchases: a plain web app and a native app keep their platforms', async () => {
    const plain = await bum(project({ 'package.json': '{"name":"site","dependencies":{"react":"19.0.0","vite":"7.0.0"}}' }), 'evidence', '--format', 'json', '--no-save');
    expect(plain.json().data.platforms).toEqual([]);
    expect((await bum(project(ios), 'evidence', '--format', 'json', '--no-save')).json().data.platforms).toEqual(['ios']);

    // A native app that also sells on the web: web checks are part of the entitlement section.
    const both = project({ ...ios, 'package.json': '{"name":"ev-app","dependencies":{"@revenuecat/purchases-capacitor":"10.0.0","@revenuecat/purchases-js":"1.85.0"}}' });
    const list = (await bum(both, 'test', '--list', '--format', 'json')).json() as Array<{ id: string; platforms: string[] }>;
    for (const c of list.filter((x) => x.platforms.includes('ios'))) await record(both, c.id, 'pass');
    let rep = (await bum(both, 'evidence', '--format', 'json', '--no-save')).json();
    expect(rep.data.platforms).toEqual(['ios', 'web']);
    expect(section(rep, 'entitlement').status).toBe('unknown');
    // --platform ios scopes to iOS and says that web was left out.
    rep = (await bum(both, 'evidence', '--platform', 'ios', '--format', 'json', '--no-save')).json();
    expect(section(rep, 'entitlement').status).toBe('pass');
    expect(rep.data.sections.find((x: { id: string }) => x.id === 'entitlement').limitations.join(' ')).toMatch(/also has web, which was not evaluated/);
  });

  it('a site with web ads but no web purchases is evaluated on the web consent checks, not the web purchase checks', async () => {
    const site = { 'package.json': '{"name":"ads-site","dependencies":{"react":"19.0.0","vite":"7.0.0","@brilliance/monetization-adapter-adsense":"0.7.0","@brilliance/monetization-adapter-tcf":"0.7.0"}}', 'monetization.config.json': JSON.stringify(getPreset('casual-game')) };
    const dir = project(site);
    const webRecord = (id: string, result: 'pass' | 'fail') => bum(dir, 'test', '--record', id, '--platform', 'web', '--result', result, '--by', 'QA', '--device', 'Chrome 140');
    let rep = (await bum(dir, 'evidence', '--format', 'json', '--no-save')).json();
    expect(rep.data.platforms).toEqual(['web']);
    expect(section(rep, 'consent')).toMatchObject({ status: 'not-run', mode: 'not-run' });
    expect(section(rep, 'entitlement').status).toBe('not-run');
    expect(rep.data.sections.find((x: { id: string }) => x.id === 'entitlement').limitations.join(' ')).toMatch(/No web purchases .* \(WEB-IAP\) were not evaluated/);
    let t = await bum(dir, 'test', '--format', 'json', '--no-save');
    expect(t.json().summary).toMatchObject({ platforms: 'web', checks: 7, pass: 0 });
    expect(t.json().data.items.map((i: { id: string }) => i.id).every((id: string) => id.startsWith('WEB-CMP-'))).toBe(true);

    for (const id of ['WEB-CMP-001', 'WEB-CMP-002', 'WEB-CMP-003', 'WEB-CMP-004', 'WEB-CMP-005', 'WEB-CMP-006', 'WEB-CMP-007']) expect((await webRecord(id, 'pass')).code).toBe(EXIT.OK);
    rep = (await bum(dir, 'evidence', '--format', 'json', '--no-save')).json();
    for (const id of ['policy', 'consent', 'device']) expect(section(rep, id).status).toBe('pass');
    // Nothing sold on the web, and the provider is never contacted: still not a pass overall.
    expect(section(rep, 'entitlement').status).toBe('not-run');
    expect(rep.status).toBe('unknown');
    // --platform web gives the same scope on this site.
    t = await bum(dir, 'test', '--platform', 'web', '--format', 'json', '--no-save');
    expect(t.json().summary).toMatchObject({ checks: 7, pass: 7 });
    expect(t.code).toBe(EXIT.OK);

    // The Google tag in index.html counts as web ads too; a native app that also runs web ads adds the web.
    const tagged = await bum(project({ 'package.json': '{"name":"tag-site"}', 'index.html': '<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"></script>' }), 'evidence', '--format', 'json', '--no-save');
    expect(tagged.json().data.platforms).toEqual(['web']);
    const both = await bum(project({ ...ios, 'package.json': '{"name":"ev-app","dependencies":{"@capacitor-community/admob":"7.0.0","@brilliance/monetization-adapter-gpt":"0.7.0"}}' }), 'evidence', '--format', 'json', '--no-save');
    expect(both.json().data.platforms).toEqual(['ios', 'web']);
    // A tag added from another page or from code counts too; one only in tests or build output does not.
    const inCode = await bum(project({ 'package.json': '{"name":"code-site","dependencies":{"react":"19.0.0"}}', 'src/ads.ts': "const s = document.createElement('script'); s.src = 'https://securepubads.g.doubleclick.net/tag/js/gpt.js';", 'pages/games.html': '<p>games</p>' }), 'evidence', '--format', 'json', '--no-save');
    expect(inCode.json().data.platforms).toEqual(['web']);
    const inPage = await bum(project({ 'package.json': '{"name":"page-site"}', 'pages/games.html': '<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"></script>' }), 'evidence', '--format', 'json', '--no-save');
    expect(inPage.json().data.platforms).toEqual(['web']);
    const notSite = await bum(project({ 'package.json': '{"name":"not-site"}', 'tests/ads.test.ts': "expect(src).toBe('https://securepubads.g.doubleclick.net/tag/js/gpt.js');", 'dist/index.html': '<script src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"></script>' }), 'evidence', '--format', 'json', '--no-save');
    expect(notSite.json().data.platforms).toEqual([]);
    // With neither web ads nor web purchases, --platform web still asks for every web check.
    const plain = await bum(project({ 'package.json': '{"name":"site","dependencies":{"react":"19.0.0"}}' }), 'test', '--platform', 'web', '--format', 'json', '--no-save');
    expect(plain.json().summary).toMatchObject({ checks: 11 });
  });

  it('a recorded failure fails the section and the run (exit 1); free-text notes are not exported', async () => {
    const dir = project(ios);
    await record(dir, 'IAP-009', 'fail', 'account B saw premium of player kim@example.com');
    const r = await bum(dir, 'evidence', '--format', 'json', '--no-save');
    expect(r.code).toBe(EXIT.VIOLATION);
    const rep = r.json();
    expect(rep.status).toBe('fail');
    expect(section(rep, 'entitlement').status).toBe('fail');
    expect(r.stdout).not.toContain('example.com');
    expect(r.stdout).not.toContain('account B saw');
    expect(r.stdout).not.toContain(dir);
  });

  it('a policy violation in the project fails the policy section', async () => {
    const dir = project({ ...ios, 'src/game.ts': 'import { AdMob } from "@capacitor-community/admob";\nAdMob.showInterstitial();\n' });
    const r = await bum(dir, 'evidence', '--format', 'json', '--no-save');
    expect(r.code).toBe(EXIT.VIOLATION);
    expect(section(r.json(), 'policy')).toMatchObject({ status: 'fail', detail: { audit: { rules: expect.arrayContaining(['UM001']) } } });
  });

  it('writes the native report and a BADS envelope with input digests', async () => {
    const dir = project({ ...ios, 'monetization.config.json': JSON.stringify(getPreset('casual-game')) });
    await record(dir, 'DEV-002', 'pass');
    const r = await bum(dir, 'evidence', '--project-id', 'ev-app', '--run-id', 'run-1');
    expect(r.code).toBe(EXIT.MISSING_EVIDENCE);
    const native = JSON.parse(readFileSync(join(dir, 'reports/monetization-evidence.json'), 'utf8'));
    expect(reportSchema(native)).toBe(true);
    const env = JSON.parse(readFileSync(join(dir, 'reports/monetization-evidence.bads.json'), 'utf8'));
    expect(env).toMatchObject({ schemaVersion: '1.0', kind: 'bads.report', projectId: 'ev-app', runId: 'run-1', targetCommit: null, dirty: null, producer: { toolId: 'universal-monetization', commit: null }, mode: 'actual', status: 'unknown', platforms: ['ios'], generatedAt: '2026-12-30T00:00:00.000Z' });
    expect(env.limitations.join(' ')).toMatch(/targetCommit is unknown/);
    const sha = (f: string) => createHash('sha256').update(readFileSync(join(dir, f))).digest('hex');
    expect(env.evidence).toEqual([
      { name: 'monetization.config.json', sha256: sha('monetization.config.json'), size: readFileSync(join(dir, 'monetization.config.json')).length, contentType: 'application/json' },
      { name: 'monetization.device-evidence.json', sha256: sha('monetization.device-evidence.json'), size: readFileSync(join(dir, 'monetization.device-evidence.json')).length, contentType: 'application/json' },
    ]);
    expect(env.sections.map((s: { id: string }) => s.id)).toEqual(['policy', 'consent', 'entitlement', 'device', 'provider']);
  });

  it('masks an e-mail address in a hand-edited evidence file; notes a platform left out by --platform', async () => {
    const dir = project({ ...ios, 'android/app/build.gradle': '', 'monetization.config.json': JSON.stringify(getPreset('casual-game')) });
    await record(dir, 'DEV-002', 'pass');
    const f = join(dir, 'monetization.device-evidence.json');
    writeFileSync(f, readFileSync(f, 'utf8').replace('"QA"', '"tester@example.com"'));
    const r = await bum(dir, 'evidence', '--platform', 'ios', '--format', 'json', '--no-save');
    expect(r.stdout).not.toMatch(/tester@example\.com/);
    expect(JSON.stringify(section(r.json(), 'consent'))).toMatch(/\[redacted\]/);
    expect(section(r.json(), 'consent')).toMatchObject({ limitations: expect.arrayContaining([expect.stringMatching(/also has android/)]) });
    expect(section(r.json(), 'policy')).toMatchObject({ status: 'pass', mode: 'actual' });
  });

  it('a corrupt evidence file is an error, not an empty pass', async () => {
    const dir = project({ ...ios, 'monetization.device-evidence.json': '{"entries":"x"}' });
    expect((await bum(dir, 'evidence', '--no-save')).code).toBe(EXIT.ERROR);
  });

  it('folds statuses without turning unknown or not-run into pass', () => {
    expect(foldChecks([])).toBe('not-run');
    expect(overallStatus(['pass', 'pass'])).toBe('pass');
    expect(overallStatus(['pass', 'not-run'])).toBe('unknown');
    expect(overallStatus(['not-run', 'not-run'])).toBe('not-run');
    expect(overallStatus(['unknown', 'fail'])).toBe('fail');
  });
});

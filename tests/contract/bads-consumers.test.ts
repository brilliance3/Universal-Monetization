/**
 * Consumer contract: what other BADS tools read from `bum`, copied from their code (not imported: no
 * cross-repo dependency). If one of these fails, a consumer breaks — change the consumer first or
 * ship the change as a new major/report type, never by editing this test to match.
 *
 * - BADS Orchestrator `packages/adapters/src/native.ts` (73330df): pins universal-monetization 0.6.0
 *   (`bads.tools.lock.json`), runs `bum audit --root . --format json --no-save`, accepts exit 0 or 1,
 *   requires reportType "monetization-audit", reads findings[].{id,severity,title,file,remediation,message}
 *   and maps severity error→high (blocker), warning→medium, other→info.
 * - BADS Orchestrator `packages/apppilot/src/reports.ts` (73330df): accepts tool.name
 *   "brilliance-universal-monetization" with reportType "monetization-revenue-report" and reads
 *   summary.{monthlyNetRevenue,currency,revenueBasis,revenueSource,monthlyCost,costBasis}.
 */
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run, type Io } from '@brilliance/monetization-cli';

const root = join(import.meta.dirname, '..', '..');
const cliVersion = (JSON.parse(readFileSync(join(root, 'packages/cli/package.json'), 'utf8')) as { version: string }).version;

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'bum-bads-'));
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(join(dir, p, '..'), { recursive: true });
    writeFileSync(join(dir, p), c);
  }
  return dir;
}

async function bum(cwd: string, ...argv: string[]) {
  let stdout = '';
  const io: Io = { cwd, out: (t) => { stdout += `${t}\n`; }, err: () => undefined, now: () => new Date('2026-12-30T00:00:00Z') };
  return { code: await run(argv, io), stdout };
}

/** The Orchestrator adapter's normalize step, reduced to what it reads. */
function orchestratorAudit(exitCode: number, stdout: string) {
  if (![0, 1].includes(exitCode)) return { outcome: 'unknown' as const };
  const j = JSON.parse(stdout) as Record<string, unknown>;
  if (j['reportType'] !== 'monetization-audit') return { outcome: 'blocked' as const };
  const list = (v: unknown) => (Array.isArray(v) ? v as Record<string, unknown>[] : []);
  const findings = list(j['findings']).map((f) => ({
    severity: f['severity'] === 'error' ? 'high' : f['severity'] === 'warning' ? 'medium' : 'info',
    source: `bum:${String(f['id'])}`,
    title: String(f['title'] ?? ''),
    location: f['file'] ? String(f['file']) : null,
    expected: String(f['remediation'] ?? ''),
    actual: String(f['message'] ?? ''),
    blocker: f['severity'] === 'error',
  }));
  return { outcome: findings.some((f) => f.blocker) ? 'fail' as const : 'pass' as const, findings };
}

describe('BADS consumers of bum (BUM-01)', () => {
  it('the version the Orchestrator pins is the version bum reports', async () => {
    expect(cliVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect((await bum(tmpdir(), '--version')).stdout.trim()).toBe(cliVersion);
  });

  it('Orchestrator: a clean project audits as pass with exit 0 and JSON only on stdout', async () => {
    const r = await bum(project({ 'package.json': '{"name":"x"}' }), 'audit', '--root', '.', '--format', 'json', '--no-save');
    expect(r.code).toBe(0);
    const n = orchestratorAudit(r.code, r.stdout);
    expect(n.outcome).toBe('pass');
    const j = JSON.parse(r.stdout);
    expect(j.tool).toEqual({ name: 'brilliance-universal-monetization', version: cliVersion });
    for (const f of j.findings) {
      expect(f).toMatchObject({ id: expect.any(String), severity: expect.stringMatching(/^(error|warning|info)$/), title: expect.any(String), message: expect.any(String) });
      if ('file' in f) expect(typeof f.file).toBe('string');
      if ('remediation' in f) expect(typeof f.remediation).toBe('string');
    }
  });

  it('Orchestrator: a direct ad-SDK call is an error finding (blocker) with exit 1', async () => {
    const dir = project({ 'package.json': '{"name":"x","dependencies":{"@capacitor-community/admob":"7.0.0"}}', 'src/game.ts': 'import { AdMob } from "@capacitor-community/admob";\nAdMob.showInterstitial();\n' });
    const r = await bum(dir, 'audit', '--root', '.', '--format', 'json', '--no-save');
    expect(r.code).toBe(1);
    const n = orchestratorAudit(r.code, r.stdout);
    expect(n.outcome).toBe('fail');
    expect(n.findings!.find((f) => f.source === 'bum:UM001')).toMatchObject({ severity: 'high', blocker: true, location: 'src/game.ts' });
  });

  it('AppPilot (via the Orchestrator): the revenue report keeps the summary fields it reads', async () => {
    const r = await bum(project({ 'package.json': '{"name":"x"}' }), 'report', '--revenue', '40', '--iap-revenue', '10', '--cost', '50', '--currency', 'USD', '--format', 'json', '--no-save');
    expect(r.code).toBe(0);
    const j = JSON.parse(r.stdout);
    expect(j.tool.name).toBe('brilliance-universal-monetization');
    expect(j.reportType).toBe('monetization-revenue-report');
    expect(j.summary).toMatchObject({ monthlyNetRevenue: 50, currency: 'USD', revenueSource: 'manual', revenueBasis: 'assumed', monthlyCost: 50, costBasis: expect.any(String) });
  });
});

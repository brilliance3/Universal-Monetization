/**
 * Consumer contract: what other BADS tools read from `bum`, copied from their code (not imported: no
 * cross-repo dependency). If one of these fails, a consumer breaks — change the consumer first or
 * ship the change as a new major/report type, never by editing this test to match.
 *
 * - BADS Orchestrator `packages/adapters/src/native.ts` (73330df): pins universal-monetization 0.6.0
 *   (`bads.tools.lock.json`), runs `bum audit --root . --format json --no-save`, accepts exit 0 or 1,
 *   requires reportType "monetization-audit", reads findings[].{id,severity,title,file,remediation,message}
 *   and maps severity error→high (blocker), warning→medium, other→info.
 * - BADS Orchestrator PR #5 (`claude/monetization-evidence-warning`, not merged yet; lock 0.7.0 / ad896cb): after the audit
 *   runs `bum evidence --root . --format json --no-save`, accepts exit 0, 1 or 3, requires reportType
 *   "monetization-evidence", reads status, summary (section → status) and findings[].{id,severity,title,message,remediation},
 *   and shows them as warnings only (error→medium, other→low, never a blocker).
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

  it('Orchestrator: bum evidence answers in the shape its warning-only step reads, and not-run is never a pass', async () => {
    const preset = JSON.parse(readFileSync(join(root, 'presets/casual-game.json'), 'utf8')) as Record<string, unknown>;
    const r = await bum(project({ 'package.json': '{"name":"x"}', 'monetization.config.json': JSON.stringify(preset) }), 'evidence', '--root', '.', '--format', 'json', '--no-save');
    expect([0, 1, 3]).toContain(r.code);
    expect(r.code).toBe(3);
    const j = JSON.parse(r.stdout);
    expect(j.tool.name).toBe('brilliance-universal-monetization');
    expect(j.reportType).toBe('monetization-evidence');
    expect(j.status).not.toBe('pass');
    expect(Object.keys(j.summary).sort()).toEqual(['consent', 'device', 'entitlement', 'policy', 'provider']);
    expect(j.summary.provider).toBe('not-run');
    for (const f of j.findings) {
      expect(['error', 'warning']).toContain(f.severity);
      expect(f).toEqual(expect.objectContaining({ id: expect.stringMatching(/^EVD-00[1-5]$/), title: expect.any(String), message: expect.any(String), remediation: expect.any(String) }));
    }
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

/**
 * The other direction: what `bum` reads from cost-optimizer. The fixture is a real report of bco 0.6.0
 * (`bco check --format json --dau 300` on its examples/usage.media-ai.json), without the price snapshot,
 * the savings levers and the low/high levels. Replace it with a new real report, never by hand.
 */
describe('cost-optimizer report (real bco 0.6.0 output)', () => {
  const report = readFileSync(join(root, 'tests/fixtures/cost-optimizer/check-0.6.0.json'), 'utf8');
  const args = ['economics', '--users', '1000', '--ad-revenue', '600', '--cost-report', 'bco.json', '--no-save', '--format', 'json'];

  it('bum economics takes the whole AI cost of the scenario, speech and video included', async () => {
    const r = await bum(project({ 'bco.json': report }), ...args, '--dau', '300');
    expect(r.code).toBe(0);
    const out = JSON.parse(r.stdout) as { summary: Record<string, unknown>; data: { costOptimizer: { monthlyAiCost: number; lines: unknown[] } } };
    expect(out.summary).toMatchObject({ costSource: 'brilliance-cost-optimizer', costBasis: 'assumed', aiCostPerUser: 0.5285 });
    expect(out.data.costOptimizer.monthlyAiCost).toBe(528.49); // bco's own total for category "ai"
    expect(out.data.costOptimizer.lines).toHaveLength(7);
  });

  it('a scenario the report does not have is missing evidence', async () => {
    expect((await bum(project({ 'bco.json': report }), ...args, '--dau', '5000')).code).toBe(3);
  });
});

/**
 * docs/BADS_HANDOFF.md carries a machine-readable `bads-handoff` block for the BADS Orchestrator.
 * This test keeps the block true to the code: version, command, entry, the steps the Orchestrator runs
 * (their real exit codes and report types), the report types it reads from files, and the exit code convention.
 * Commit and digests are not checked here: the Orchestrator's own scripts recompute them.
 *
 * The block names the release the Orchestrator locks, which can be older than the code on `main`: a version PR
 * bumps the packages before anyone touches this document. So the block's version must be a released version
 * (a heading in the cli changelog) no newer than the code, and the steps are checked against the code as it is.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXIT, run, type Io } from '@brilliance/monetization-cli';

const root = join(import.meta.dirname, '..', '..');
const doc = readFileSync(join(root, 'docs/BADS_HANDOFF.md'), 'utf8');
const block = /```json bads-handoff\n([\s\S]*?)\n```/.exec(doc);

interface Handoff {
  schemaVersion: string; toolId: string; version: string; releaseCommit: string; tag: string | null; command: string; entry: string;
  allowedCommands: string[];
  steps: Array<{ name: string; args: string[]; expect: number[]; reportType: string; decides: boolean }>;
  fileReports: Array<{ reportType: string; summaryFields: string[] }>;
  exitCodes: Record<string, number>;
  candidateCheck: { verdict: string; candidate: { failed: number; skipped: number }; presentLock: { failed: number } };
  notAPass: string[];
}

async function bum(cwd: string, argv: string[]) {
  let stdout = '';
  const io: Io = { cwd, out: (t) => { stdout += `${t}\n`; }, err: () => undefined, now: () => new Date('2026-12-31T00:00:00Z') };
  const code = await run(argv, io);
  return { code, stdout };
}

describe('docs/BADS_HANDOFF.md bads-handoff block', () => {
  it('is present and parses', () => {
    expect(block).not.toBeNull();
  });
  const h = JSON.parse(block?.[1] ?? '{}') as Handoff;
  const cli = JSON.parse(readFileSync(join(root, 'packages/cli/package.json'), 'utf8')) as { version: string; bin: Record<string, string> };
  const schema = JSON.parse(readFileSync(join(root, 'schemas/report.schema.json'), 'utf8')) as { properties: { reportType: { enum: string[] } } };

  const semver = (v: string) => v.split('.').map(Number) as [number, number, number];
  const notNewer = (a: string, b: string) => { const [x, y] = [semver(a), semver(b)]; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! < y[i]!; return true; };

  it('names a released version no newer than the code, the command and the entry', () => {
    expect(h).toMatchObject({ schemaVersion: '1.0', toolId: 'universal-monetization', command: 'bum' });
    expect(h.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(notNewer(h.version, cli.version), `${h.version} is newer than the cli ${cli.version}`).toBe(true);
    expect(readFileSync(join(root, 'packages/cli/CHANGELOG.md'), 'utf8')).toMatch(new RegExp(`^## ${h.version.replace(/\./g, '\\.')}$`, 'm'));
    expect(readFileSync(join(root, 'packages/cli/src/version.generated.ts'), 'utf8')).toContain(`TOOL_VERSION = "${cli.version}"`);
    expect(`packages/cli/${cli.bin['bum']!.replace(/^\.\//, '')}`).toBe(h.entry);
    expect(h.releaseCommit).toMatch(/^[0-9a-f]{40}$/);
    expect(h.tag === null || h.tag === `v${h.version}`).toBe(true);
  });

  it('keeps the exit code convention and never lists not-run or unknown as a pass', () => {
    expect(h.exitCodes).toEqual({ ok: EXIT.OK, violation: EXIT.VIOLATION, error: EXIT.ERROR, missingEvidence: EXIT.MISSING_EVIDENCE });
    expect(h.notAPass).toEqual(['not-run', 'unknown']);
    expect(h.candidateCheck.verdict).toBe('compatible');
    expect([h.candidateCheck.candidate.failed, h.candidateCheck.candidate.skipped, h.candidateCheck.presentLock.failed]).toEqual([0, 0, 0]);
  });

  it('lists only report types the schema knows', () => {
    for (const r of [...h.steps.map((s) => s.reportType), ...h.fileReports.map((f) => f.reportType)]) expect(schema.properties.reportType.enum).toContain(r);
  });

  it('allows exactly the steps it describes; only the audit decides', () => {
    expect(h.allowedCommands).toEqual(h.steps.map((s) => s.name));
    expect(h.steps.filter((s) => s.decides).map((s) => s.name)).toEqual(['audit']);
  });

  it('each step answers as described when run on a project', async () => {
    const preset = readFileSync(join(root, 'presets/casual-game.json'), 'utf8');
    for (const s of h.steps) {
      const d = mkdtempSync(join(tmpdir(), 'bum-handoff-'));
      writeFileSync(join(d, 'package.json'), '{"name":"x"}');
      writeFileSync(join(d, 'monetization.config.json'), preset);
      const r = await bum(d, s.args.map((a) => (a === '.' ? d : a)));
      expect(s.expect, s.name).toContain(r.code);
      const j = JSON.parse(r.stdout) as { reportType: string; tool: { version: string } };
      expect(j.reportType).toBe(s.reportType);
      expect(j.tool.version).toBe(cli.version);
    }
  });
});

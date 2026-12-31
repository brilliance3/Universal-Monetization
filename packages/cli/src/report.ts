import { basename, isAbsolute, join } from 'node:path';
import { TOOL_NAME, TOOL_VERSION, gitCommit, readJsonFile, writeText, type Io } from './io.js';

export type ReportType = 'monetization-audit' | 'monetization-detect' | 'monetization-simulation' | 'monetization-doctor' | 'monetization-integration-plan' | 'monetization-migration-plan' | 'monetization-device-test' | 'monetization-revenue-report' | 'monetization-optimization' | 'monetization-update' | 'monetization-unit-economics' | 'monetization-evidence' | 'monetization-revenue-export' | 'monetization-experiment';
export type ReportStatus = 'pass' | 'warning' | 'fail' | 'blocked' | 'unknown' | 'not-run' | 'not-applicable' | 'unsupported';
export type Severity = 'error' | 'warning' | 'info';

export interface Finding {
  id: string;
  severity: Severity;
  title: string;
  message: string;
  file?: string;
  line?: number;
  remediation?: string;
}

/** Versioned report envelope — `schemas/report.schema.json`. */
export interface Report {
  schemaVersion: '1.0.0';
  reportType: ReportType;
  tool: { name: typeof TOOL_NAME; version: string };
  generatedAt: string;
  project: { name: string | null; root: string; commit: string | null };
  status: ReportStatus;
  summary: Record<string, number | string | boolean | null>;
  findings?: Finding[];
  data?: Record<string, unknown>;
  decision?: { releaseBlocked: boolean; requiresReview: boolean };
  limitations: string[];
}

export function projectName(root: string): string | null {
  const pkg = readJsonFile(join(root, 'package.json'));
  if (pkg.ok && typeof (pkg.value as { name?: unknown }).name === 'string') return (pkg.value as { name: string }).name;
  return basename(root) || null;
}

export function makeReport(io: Io, root: string, reportType: ReportType, body: Omit<Report, 'schemaVersion' | 'reportType' | 'tool' | 'generatedAt' | 'project'>): Report {
  return {
    schemaVersion: '1.0.0',
    reportType,
    tool: { name: TOOL_NAME, version: TOOL_VERSION },
    generatedAt: io.now().toISOString(),
    // `root` is recorded as "." to avoid leaking local absolute paths into shared reports.
    project: { name: projectName(root), root: '.', commit: gitCommit(root) },
    ...body,
  };
}

export function statusFromFindings(findings: Finding[]): ReportStatus {
  if (findings.some((f) => f.severity === 'error')) return 'fail';
  if (findings.some((f) => f.severity === 'warning')) return 'warning';
  return 'pass';
}

export function findingsMarkdown(findings: Finding[]): string {
  if (findings.length === 0) return '_No findings._\n';
  const icon = { error: '❌', warning: '⚠️', info: 'ℹ️' } as const;
  return findings
    .map((f) => {
      const loc = f.file ? ` — \`${f.file}${f.line ? `:${f.line}` : ''}\`` : '';
      const fix = f.remediation ? `\n  - Fix: ${f.remediation}` : '';
      return `- ${icon[f.severity]} **${f.id} ${f.title}**${loc}\n  - ${f.message}${fix}`;
    })
    .join('\n') + '\n';
}

export function reportMarkdown(r: Report, title: string, extra = ''): string {
  const summary = Object.entries(r.summary).map(([k, v]) => `| ${k} | ${v ?? '—'} |`).join('\n');
  return [
    `# ${title}`,
    '',
    `- Tool: ${r.tool.name} ${r.tool.version}`,
    `- Generated: ${r.generatedAt}`,
    `- Project: ${r.project.name ?? '—'}${r.project.commit ? ` @ ${r.project.commit.slice(0, 12)}` : ''}`,
    `- Status: **${r.status}**`,
    '',
    '## Summary',
    '',
    '| Item | Value |',
    '| --- | --- |',
    summary,
    '',
    ...(r.findings ? ['## Findings', '', findingsMarkdown(r.findings)] : []),
    extra,
    ...(r.limitations.length ? ['## Limitations', '', ...r.limitations.map((l) => `- ${l}`), ''] : []),
  ].join('\n');
}

/** Write `<out>/<base>.json` and optionally `<out>/<base>.md`. Returns written paths. */
export function saveReport(root: string, out: string, base: string, report: Report, markdown?: string): string[] {
  const dir = isAbsolute(out) ? out : join(root, out);
  const written = [join(dir, `${base}.json`)];
  writeText(written[0]!, JSON.stringify(report, null, 2) + '\n');
  if (markdown !== undefined) {
    written.push(join(dir, `${base}.md`));
    writeText(written[1]!, markdown);
  }
  return written;
}

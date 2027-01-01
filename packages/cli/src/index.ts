import { readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { PRESET_IDS, getPreset, resolveConfig, validateConfig, type PresetId } from '@brilliance/monetization-config-schema';
import {
  aiCostFromCostOptimizerSimulation,
  bigQueryAdRevenueSql,
  computeCostRecovery,
  computeUnitEconomics,
  parseAppPilotMetrics,
  parseCostOptimizerReport,
  parseRevenueCatEvents,
  parseRevenueFile,
  recommendPolicy,
  summarizeTransactions,
  summarizeRevenue,
  type AppPilotMetrics,
  type ExternalAiCost,
  type ExternalCost,
  type FreeTierLimits,
  type TierUsageInput,
  type UnitEconomicsResult,
  type RecommendationInput,
  type RevenueSummary,
} from '@brilliance/monetization-revenue-engine';
import { UsageError, parse, type Flags } from './args.js';
import { EXIT, TOOL_VERSION, defaultIo, exists, readJsonFile, writeText, type Io } from './io.js';
import { makeReport, reportMarkdown, saveReport, statusFromFindings, type Finding, type Report } from './report.js';
import { audit, stripSchema } from './commands/audit.js';
import { detect, detectText } from './commands/detect.js';
import { gitClean, planIntegrationChanges } from './commands/integrate.js';
import { applyMigration, planMigration } from './commands/migrate.js';
import { DEVICE_CHECKLIST, EVIDENCE_FILE, detectedPlatforms, evaluateChecklist, parsePlatform, readEvidence, skippedWebChecks, webUse, writeEvidence, type DevicePlatform } from './commands/device-test.js';
import { unifiedDiff } from './diff.js';
import { remoteConfigTemplate } from './commands/remote-config.js';
import { proposeOptimization } from './commands/optimize.js';
import { checkForUpdates } from './commands/update.js';
import { collectEvidence, type BadsEnvelope } from './commands/evidence.js';
import { proposeExperiment, readbackExperiment, type ExperimentProposal } from './commands/experiment.js';
import { gitClean as gitState } from './commands/integrate.js';

export { audit, detect, makeReport, type Report, type Finding, type Io };
export { EXIT } from './io.js';

const HELP = `bum ${TOOL_VERSION} — Brilliance Universal Monetization CLI

Usage: bum <command> [options]

Implemented:
  detect                 Detect platform, frameworks, Firebase, ad/IAP/consent SDKs
  init                   Create monetization.config.json from a preset
  validate               Validate monetization.config.json (schema + safety limits)
  audit                  Policy & security audit → reports/monetization-audit.{json,md}
  doctor                 Diagnose SDK setup and environment
  simulate               Cost-recovery simulation → reports/revenue-simulation.json
  integrate              Integration plan + diff; --apply writes it (clean git tree only)
  migrate                Plan to route direct ad-SDK calls (UM001) through the SDK; --apply marks each site (clean git tree only)
  test                   Device verification checklist; record human-verified results
  remote-config          Firebase Remote Config template from monetization.config.json
  report                 Revenue (AdMob/BigQuery export files) vs operating cost → reports/revenue-report.{json,md}
  economics              Per-user AI cost vs revenue (AppPilot metrics, cost-optimizer simulation) → reports/unit-economics.{json,md}
  optimize               Rule-based policy proposal from a revenue report (reductions only; never applied)
  update                 Compare SDK packages, config schema and Remote Config template with this CLI; --apply migrates the config
  disable                Turn ads off in monetization.config.json (dry run unless --apply)
  revenue-export         IAP revenue from RevenueCat webhook events (dedupe, sandbox excluded, actual/estimate/unknown) → reports/revenue-export.json
  experiment             Experiment proposal with guardrails (never applied); --readback compares a published Remote Config template
  evidence               Consent/entitlement/device/provider evidence for BADS → reports/monetization-evidence.json (+ .bads.json envelope)

Common options:
  --root <dir>           Project root (default: cwd)
  --format text|json|md  Output format; json prints only JSON on stdout
  --out <dir>            Report directory (default: reports)
  --no-save              Do not write report files
  -h, --help             Show help

Exit codes: 0 ok · 1 policy violation · 2 usage/internal error · 3 missing evidence
`;

const PLANNED: Record<string, string> = {
};

type Command = (argv: string[], io: Io) => Promise<number>;

/** Run the CLI. Returns the exit code; never calls process.exit. */
export async function run(argv: string[], io: Io = defaultIo): Promise<number> {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') { io.out(HELP); return EXIT.OK; }
  if (cmd === '--version' || cmd === '-v' || cmd === 'version') { io.out(TOOL_VERSION); return EXIT.OK; }
  if (cmd in PLANNED) {
    io.err(`bum ${cmd}: not implemented yet — planned for ${PLANNED[cmd]}. See docs/implementation-plan.md.`);
    return EXIT.ERROR;
  }
  const commands: Record<string, Command> = { detect: cmdDetect, init: cmdInit, validate: cmdValidate, audit: cmdAudit, doctor: cmdDoctor, simulate: cmdSimulate, integrate: cmdIntegrate, migrate: cmdMigrate, test: cmdTest, 'remote-config': cmdRemoteConfig, report: cmdReport, economics: cmdEconomics, optimize: cmdOptimize, update: cmdUpdate, disable: cmdDisable, evidence: cmdEvidence, 'revenue-export': cmdRevenueExport, experiment: cmdExperiment };
  const command = commands[cmd];
  if (!command) { io.err(`bum: unknown command "${cmd}"\n\n${HELP}`); return EXIT.ERROR; }
  try {
    return await command(rest, io);
  } catch (e) {
    if (e instanceof UsageError) { io.err(`bum ${cmd}: ${e.message}`); return EXIT.ERROR; }
    io.err(`bum ${cmd}: ${(e as Error).message}`);
    return EXIT.ERROR;
  }
}

function rootOf(flags: Flags, io: Io): string {
  return resolve(io.cwd, flags.root);
}

function emit(io: Io, flags: Flags, report: Report, text: string, md: string): void {
  if (flags.format === 'json') io.out(JSON.stringify(report, null, 2));
  else if (flags.format === 'md') io.out(md);
  else io.out(text);
}

function savedNote(io: Io, flags: Flags, paths: string[], root: string): void {
  if (flags.format === 'json' || paths.length === 0) return;
  io.out(`\nSaved: ${paths.map((p) => p.startsWith(root) ? p.slice(root.length + 1) : p).join(', ')}`);
}

// ---------------------------------------------------------------------------

async function cmdDetect(argv: string[], io: Io): Promise<number> {
  const { flags } = parse(argv, {}, io.cwd);
  if (flags.help) { io.out('bum detect [--root dir] [--format text|json|md] [--no-save]'); return EXIT.OK; }
  const root = rootOf(flags, io);
  const d = detect(root);
  const report = makeReport(io, root, 'monetization-detect', {
    status: 'pass',
    summary: { frameworks: d.frameworks.join(', ') || null, adSdks: d.adSdks.length, iapSdks: d.iapSdks.length, firebase: d.firebase.used, suggestedPreset: d.suggestedPreset },
    data: { ...d },
    limitations: ['Static file inspection only; native project settings are read, not executed.'],
  });
  const md = reportMarkdown(report, 'Monetization detection', `## Details\n\n\`\`\`\n${detectText(d)}\n\`\`\`\n`);
  const saved = flags.save ? saveReport(root, flags.out, 'monetization-detect', report) : [];
  emit(io, flags, report, detectText(d), md);
  savedNote(io, flags, saved, root);
  return EXIT.OK;
}

async function cmdInit(argv: string[], io: Io): Promise<number> {
  const { flags } = parse(argv, { preset: { type: 'string' }, force: { type: 'boolean' }, config: { type: 'string' } }, io.cwd);
  if (flags.help) { io.out(`bum init [--preset ${PRESET_IDS.join('|')}] [--force] [--config path]`); return EXIT.OK; }
  const root = rootOf(flags, io);
  const target = join(root, (flags['config'] as string | undefined) ?? 'monetization.config.json');
  const d = detect(root);
  const preset = ((flags['preset'] as string | undefined) ?? d.suggestedPreset) as PresetId;
  if (!(PRESET_IDS as readonly string[]).includes(preset)) throw new UsageError(`unknown preset "${preset}" (choose one of ${PRESET_IDS.join(', ')})`);
  if (exists(target) && !flags['force']) {
    io.err(`${target} already exists. Use --force to overwrite, or edit it and run \`bum validate\`.`);
    return EXIT.VIOLATION;
  }
  const schemaRef = 'https://github.com/brilliance3/universal-monetization/schemas/monetization.schema.json';
  writeText(target, JSON.stringify({ $schema: schemaRef, ...getPreset(preset) }, null, 2) + '\n');
  if (flags.format === 'json') io.out(JSON.stringify({ written: 'monetization.config.json', preset, presetReason: flags['preset'] ? 'explicit' : d.presetReason }));
  else {
    io.out(`Created monetization.config.json from preset "${preset}"${flags['preset'] ? '' : ` (${d.presetReason})`}.`);
    io.out('Defaults: rewarded + house ads only, interstitial/banner/app-open off, consent required.');
    io.out('Next: confirm privacy.audience, then run `bum validate` and `bum integrate`.');
  }
  return EXIT.OK;
}

function loadConfig(root: string, flags: Flags): { path: string; result: ReturnType<typeof readJsonFile> } {
  const rel = (flags['config'] as string | undefined) ?? 'monetization.config.json';
  const path = isAbsolute(rel) ? rel : join(root, rel);
  return { path: rel, result: readJsonFile(path) };
}

async function cmdValidate(argv: string[], io: Io): Promise<number> {
  const { flags } = parse(argv, { config: { type: 'string' } }, io.cwd);
  if (flags.help) { io.out('bum validate [--config monetization.config.json] [--format json]'); return EXIT.OK; }
  const root = rootOf(flags, io);
  const { path, result } = loadConfig(root, flags);
  if (!result.ok) {
    const msg = `${path}: ${result.reason}`;
    if (flags.format === 'json') io.out(JSON.stringify({ valid: false, errors: [{ path: '', message: msg }], warnings: [] }));
    else io.err(msg);
    return result.reason === 'not found' ? EXIT.MISSING_EVIDENCE : EXIT.VIOLATION;
  }
  const resolved = resolveConfig({ config: stripSchema(result.value) as never });
  // Validate the file exactly as written (not merged with the preset) so missing keys are reported.
  const v = validateConfig(stripSchema(result.value));
  const out = { valid: v.ok, errors: v.errors, warnings: v.warnings, effective: v.ok ? resolved.config : null };
  if (flags.format === 'json') io.out(JSON.stringify(out, null, 2));
  else {
    io.out(v.ok ? `✔ ${path} is valid` : `✖ ${path} is invalid`);
    for (const e of v.errors) io.out(`  error   ${e.path || '(root)'}: ${e.message}`);
    for (const w of v.warnings) io.out(`  warning ${w.path}: ${w.message}`);
  }
  return v.ok ? EXIT.OK : EXIT.VIOLATION;
}

async function cmdAudit(argv: string[], io: Io): Promise<number> {
  const { flags } = parse(argv, { config: { type: 'string' }, strict: { type: 'boolean' } }, io.cwd);
  if (flags.help) { io.out('bum audit [--config path] [--strict] [--format text|json|md] [--out reports] [--no-save]'); return EXIT.OK; }
  const root = rootOf(flags, io);
  const r = audit({ root, ...(flags['config'] ? { configPath: flags['config'] as string } : {}) });
  const count = (s: Finding['severity']) => r.findings.filter((f) => f.severity === s).length;
  const status = statusFromFindings(r.findings);
  const report = makeReport(io, root, 'monetization-audit', {
    status,
    summary: { errors: count('error'), warnings: count('warning'), info: count('info'), filesScanned: r.filesScanned, configFound: r.configFound },
    findings: r.findings,
    decision: { releaseBlocked: status === 'fail', requiresReview: status !== 'pass' },
    limitations: [
      'Static analysis only: runtime behaviour is covered by the SDK test suite, not by this audit.',
      'Real-device checks (iOS/Android), live ad accounts and store review are not verified by this command.',
    ],
  });
  const md = reportMarkdown(report, 'Monetization audit');
  const saved = flags.save ? saveReport(root, flags.out, 'monetization-audit', report, md) : [];
  const text = [
    `Audit: ${status.toUpperCase()} — ${count('error')} error(s), ${count('warning')} warning(s), ${count('info')} info, ${r.filesScanned} files scanned`,
    ...r.findings.map((f) => `  [${f.severity}] ${f.id} ${f.title}${f.file ? ` (${f.file}${f.line ? `:${f.line}` : ''})` : ''}\n          ${f.message}`),
  ].join('\n');
  emit(io, flags, report, text, md);
  savedNote(io, flags, saved, root);
  if (status === 'fail') return EXIT.VIOLATION;
  if (status === 'warning' && flags['strict']) return EXIT.VIOLATION;
  return EXIT.OK;
}

async function cmdDoctor(argv: string[], io: Io): Promise<number> {
  const { flags } = parse(argv, { config: { type: 'string' } }, io.cwd);
  if (flags.help) { io.out('bum doctor [--config path] [--format json]'); return EXIT.OK; }
  const root = rootOf(flags, io);
  const d = detect(root);
  const checks: { id: string; status: 'pass' | 'warning' | 'fail' | 'info'; message: string }[] = [];
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  checks.push({ id: 'node', status: nodeMajor >= 20 ? 'pass' : 'fail', message: `Node ${process.versions.node} (requires ≥ 20 for the CLI)` });
  const { path, result } = loadConfig(root, flags);
  if (!result.ok) checks.push({ id: 'config', status: result.reason === 'not found' ? 'warning' : 'fail', message: `${path}: ${result.reason}` });
  else {
    const v = validateConfig(stripSchema(result.value));
    checks.push({ id: 'config', status: v.ok ? (v.warnings.length ? 'warning' : 'pass') : 'fail', message: v.ok ? `${path} valid${v.warnings.length ? ` (${v.warnings.length} warning(s))` : ''}` : `${path}: ${v.errors.length} error(s) — run bum validate` });
    if (v.config) checks.push({ id: 'audience', status: 'info', message: `privacy.audience = ${v.config.privacy.audience} (must be confirmed by the developer)` });
  }
  checks.push({ id: 'sdk', status: d.frameworks.length || d.packageManager ? 'pass' : 'warning', message: `stack: ${d.frameworks.join(', ') || 'unknown'}` });
  checks.push({ id: 'ad-sdk', status: 'info', message: d.adSdks.length ? `ad SDKs: ${d.adSdks.join(', ')}` : 'no ad SDK installed (Mock Provider only — fine for development)' });
  if (d.adSdks.length && !d.consentSdks.length) checks.push({ id: 'consent', status: 'warning', message: 'ad SDK present without consent tooling (UMP/ATT)' });
  if (d.platforms.ios) checks.push({ id: 'ios', status: 'info', message: 'iOS project found — ATT usage description and Privacy Manifest must be reviewed manually' });
  if (d.platforms.android) checks.push({ id: 'android', status: 'info', message: 'Android project found — AdMob App ID meta-data and Data Safety form must be reviewed manually' });
  const worst = checks.some((c) => c.status === 'fail') ? 'fail' : checks.some((c) => c.status === 'warning') ? 'warning' : 'pass';
  const report = makeReport(io, root, 'monetization-doctor', { status: worst, summary: Object.fromEntries(checks.map((c) => [c.id, c.status])), data: { checks, detection: d }, limitations: ['Does not contact ad networks, stores or Firebase.'] });
  const icon = { pass: '✔', warning: '!', fail: '✖', info: '·' } as const;
  const text = checks.map((c) => `${icon[c.status]} ${c.id.padEnd(9)} ${c.message}`).join('\n');
  emit(io, flags, report, text, reportMarkdown(report, 'bum doctor', `## Checks\n\n${checks.map((c) => `- ${icon[c.status]} **${c.id}** — ${c.message}`).join('\n')}\n`));
  return worst === 'fail' ? EXIT.VIOLATION : EXIT.OK;
}

function num(flags: Flags, key: string): number | undefined {
  const v = flags[key];
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new UsageError(`--${key} must be a number`);
  return n;
}

interface LoadedCost { cost: number | undefined; basis: string; currency: string | null; external: ExternalCost | null }

/** `--cost N`, else a cost-optimizer report (`--cost-report`, default `.cost/reports/latest.json`) if one exists. */
function loadCost(root: string, flags: Flags, limitations: string[]): LoadedCost | { error: string } {
  const cost = num(flags, 'cost');
  if (cost !== undefined) return { cost, basis: 'assumed', currency: null, external: null };
  const reportPath = (flags['cost-report'] as string | undefined) ?? '.cost/reports/latest.json';
  const file = readJsonFile(isAbsolute(reportPath) ? reportPath : join(root, reportPath));
  if (!file.ok) return { cost: undefined, basis: 'unknown', currency: null, external: null };
  const parsed = parseCostOptimizerReport(file.value);
  if (!parsed.ok) return { error: `${reportPath}: ${parsed.reason}` };
  limitations.push(`Cost from ${reportPath} (brilliance-cost-optimizer ${parsed.value.sourceVersion}, basis: ${parsed.value.basis}).`);
  return { cost: parsed.value.monthlyCost, basis: parsed.value.basis, currency: parsed.value.currency, external: parsed.value };
}

async function cmdSimulate(argv: string[], io: Io): Promise<number> {
  const { flags } = parse(argv, {
    revenue: { type: 'string' }, 'gross-revenue': { type: 'string' }, fee: { type: 'string' }, cost: { type: 'string' },
    'cost-report': { type: 'string' }, target: { type: 'string' }, currency: { type: 'string' }, metrics: { type: 'string' },
  }, io.cwd);
  if (flags.help) {
    io.out('bum simulate (--revenue N | --gross-revenue N [--fee pct]) (--cost N | --cost-report .cost/reports/latest.json) [--target 130] [--currency KRW] [--metrics metrics.json]');
    return EXIT.OK;
  }
  const root = rootOf(flags, io);
  const limitations: string[] = [];
  const loaded = loadCost(root, flags, limitations);
  if ('error' in loaded) { io.err(loaded.error); return EXIT.MISSING_EVIDENCE; }
  const cost = loaded.cost;
  const costBasis = loaded.basis;
  const currency = (flags['currency'] as string | undefined) ?? loaded.currency ?? 'KRW';
  const gross = num(flags, 'gross-revenue');
  const fee = num(flags, 'fee') ?? 0;
  let revenue = num(flags, 'revenue');
  if (revenue === undefined && gross !== undefined) revenue = Math.round(gross * (1 - fee / 100) * 100) / 100;
  if (cost === undefined || revenue === undefined) {
    io.err('bum simulate: need --revenue (or --gross-revenue) and --cost (or a cost-optimizer report at .cost/reports/latest.json).');
    return EXIT.MISSING_EVIDENCE;
  }
  const target = num(flags, 'target') ?? 130;
  const result = computeCostRecovery({ monthlyNetRevenue: revenue, monthlyCost: cost, targetRatio: target });

  let recommendations = null;
  if (flags['metrics']) {
    const m = readJsonFile(join(root, flags['metrics'] as string));
    if (!m.ok) { io.err(`--metrics: ${m.reason}`); return EXIT.MISSING_EVIDENCE; }
    recommendations = recommendPolicy({ ...(m.value as Omit<RecommendationInput, 'monthlyNetRevenue' | 'monthlyCost'>), monthlyNetRevenue: revenue, monthlyCost: cost, targetRatio: target });
  } else {
    limitations.push('No --metrics given: 7/30-day retention, complaint and error metrics were not analysed, so no policy change is recommended (spec §10.4).');
  }
  limitations.push('Revenue figures are user-supplied estimates unless sourced from a provider reporting API (Phase 4).');

  const report = makeReport(io, root, 'monetization-simulation', {
    status: result.status === 'below_break_even' ? 'warning' : 'pass',
    summary: { currency, monthlyNetRevenue: revenue, monthlyCost: cost, costBasis, ratio: result.ratio, targetRatio: target, status: result.status },
    data: { input: { monthlyNetRevenue: revenue, monthlyCost: cost, targetRatio: target, grossRevenue: gross ?? null, feePercent: fee, currency }, result, recommendations },
    limitations,
  });
  const fmt = (n: number) => n.toLocaleString('en-US');
  const text = [
    `Cost recovery: ${result.ratio === null ? 'n/a (no cost)' : `${result.ratio}%`} (target ${target}%) — ${result.status}`,
    `  Net revenue      ${fmt(revenue)} ${currency}`,
    `  Operating cost   ${fmt(cost)} ${currency} (${costBasis})`,
    `  Target revenue   ${fmt(result.targetRevenue)} ${currency}`,
    `  After cost       ${fmt(result.surplus)} ${currency}`,
    `  Gap to target    ${fmt(result.gapToTarget)} ${currency}`,
    ...(recommendations ? ['Recommendations:', ...recommendations.map((r) => `  - ${r.action}${r.target ? ` [${r.target}]` : ''}: ${r.reason}${r.requiresApproval ? ' (requires approval)' : ''}`)] : []),
  ].join('\n');
  const saved = flags.save ? saveReport(root, flags.out, 'revenue-simulation', report) : [];
  emit(io, flags, report, text, reportMarkdown(report, 'Revenue simulation'));
  savedNote(io, flags, saved, root);
  return EXIT.OK;
}

async function cmdIntegrate(argv: string[], io: Io): Promise<number> {
  const { flags } = parse(argv, { preset: { type: 'string' }, apply: { type: 'boolean' }, 'dry-run': { type: 'boolean' } }, io.cwd);
  if (flags.help) { io.out('bum integrate [--preset id] [--dry-run | --apply]   Shows the plan and the diff; --apply writes it (git tree must be clean).'); return EXIT.OK; }
  const root = rootOf(flags, io);
  const d = detect(root);
  const preset = ((flags['preset'] as string | undefined) ?? d.suggestedPreset) as PresetId;
  if (!(PRESET_IDS as readonly string[]).includes(preset)) throw new UsageError(`unknown preset "${preset}"`);
  const apply = flags['apply'] === true && flags['dry-run'] !== true;
  const plan = planIntegrationChanges(root, preset, d.packageManager);
  if (apply) {
    const git = gitClean(root);
    if (!git.ok) { io.err(`bum integrate --apply refused: ${git.reason}. Nothing was changed.`); return EXIT.VIOLATION; }
  }
  const a = audit({ root });
  const bypasses = a.findings.filter((f) => f.id === 'UM001');
  const diff = plan.changes.map((c) => `# ${c.path} — ${c.reason}\n${unifiedDiff(c.path, c.before, c.after)}`).join('\n\n');
  if (apply) for (const c of plan.changes) writeText(join(root, c.path), c.after);
  const manual = [...plan.manual, ...(bypasses.length ? [`Route direct ad-SDK calls through the SDK (UM001 in ${[...new Set(bypasses.map((b) => b.file ?? '?'))].join(', ')}): see \`bum migrate\`.`] : []), 'Verify: bum validate && bum audit, then on devices: bum test.'];
  const untouched = ['game logic', 'UI design system', 'authentication', 'Firebase Security Rules'];
  const md = [
    `# Integration plan (${apply ? 'applied' : 'dry run'})`,
    '',
    `Preset: **${preset}** · Stack: ${d.frameworks.join(', ') || 'unknown'} · Provider: ${plan.provider} (test mode) · Package manager: ${d.packageManager ?? 'unknown'}`,
    '',
    apply ? `${plan.changes.length} file(s) written. Review with \`git diff\`; undo with \`git checkout -- . && git clean -fd\` (only bum's changes exist, the tree was clean).` : `No files were changed. Re-run with \`--apply\` on a clean git tree to write the ${plan.changes.length} change(s) below.`,
    '',
    '## File changes',
    '',
    plan.changes.length ? `\`\`\`diff\n${diff}\n\`\`\`` : '_Nothing to change: already integrated._',
    '',
    '## Remaining manual steps',
    '',
    ...manual.map((m, i) => `${i + 1}. ${m}`),
    '',
    `Out of scope (never modified): ${untouched.join(', ')}.`,
    '',
  ].join('\n');
  const report = makeReport(io, root, 'monetization-integration-plan', {
    status: apply ? 'pass' : 'not-run',
    summary: { preset, provider: plan.provider, fileChanges: plan.changes.length, manualSteps: manual.length, directSdkCalls: bypasses.length, applied: apply },
    data: { changes: plan.changes.map((c) => ({ path: c.path, action: c.before === null ? 'create' : 'modify', reason: c.reason })), manualSteps: manual, detection: d },
    limitations: [
      'Dependencies are added to package.json but not installed.',
      'Only new files, package.json and a single <App /> root wrap are edited; everything else is a manual step.',
      'The published @brilliance packages are not on a registry yet; use the workspace packages until release.',
    ],
  });
  const saved = flags.save ? [...saveReport(root, flags.out, 'integration-plan', report), (() => { const p = join(isAbsolute(flags.out) ? flags.out : join(root, flags.out), 'integration-plan.md'); writeText(p, md); return p; })()] : [];
  emit(io, flags, report, md, md);
  savedNote(io, flags, saved, root);
  return EXIT.OK;
}

async function cmdMigrate(argv: string[], io: Io): Promise<number> {
  const { flags } = parse(argv, { apply: { type: 'boolean' } }, io.cwd);
  if (flags.help) {
    io.out([
      'bum migrate [--format text|json|md] [--no-save]   Read-only plan for direct ad-SDK calls (UM001).',
      'bum migrate --apply                              Put a TODO(bum-migrate UM001) comment with the replacement above each site.',
      '                                                 Never rewrites the calls themselves. Git tree must be clean; re-runs skip marked sites.',
    ].join('\n'));
    return EXIT.OK;
  }
  const root = rootOf(flags, io);
  const apply = flags['apply'] === true;
  if (apply) {
    const git = gitClean(root);
    if (!git.ok) { io.err(`bum migrate --apply refused: ${git.reason}. Nothing was changed.`); return EXIT.VIOLATION; }
  }
  const { sites, filesScanned } = planMigration(root);
  const applied = apply ? applyMigration(root, sites) : null;
  const report = makeReport(io, root, 'monetization-migration-plan', {
    status: sites.length ? 'warning' : 'pass',
    summary: {
      sites: sites.length, files: new Set(sites.map((s) => s.file)).size, filesScanned,
      ...(applied ? { annotated: applied.annotated, alreadyAnnotated: applied.alreadyAnnotated, filesChanged: applied.files.length } : {}),
    },
    data: { sites, ...(applied ? { filesChanged: applied.files } : {}) },
    limitations: [
      applied ? 'Only TODO comments were added; every call still has to be routed through the SDK by hand, so UM001 remains until then.' : 'Read-only: no file is modified.',
      'Pattern-based detection (same rules as bum audit UM001); calls built dynamically are not found.',
    ],
  });
  const body = sites.length
    ? sites.map((s, i) => `${i + 1}. \`${s.file}${s.line ? `:${s.line}` : ''}\` (${s.kind})\n   - now: \`${s.code}\`\n   - use: ${s.replacement}`).join('\n')
    : 'No direct ad-SDK use found outside the adapter layer.';
  const appliedNote = applied
    ? `Marked ${applied.annotated} site(s) in ${applied.files.length} file(s)${applied.alreadyAnnotated ? `; ${applied.alreadyAnnotated} already marked` : ''}. Review with \`git diff\`; search for TODO(bum-migrate UM001).`
    : '';
  const md = reportMarkdown(report, applied ? 'Migration plan (sites marked)' : 'Migration plan (dry run)', `## Sites\n\n${body}\n\n${appliedNote ? `${appliedNote}\n\n` : ''}After migrating, run \`bum audit\` — UM001 must be gone.\n`);
  const saved = flags.save ? saveReport(root, flags.out, 'migration-plan', report, md) : [];
  emit(io, flags, report, `Migration plan: ${sites.length} site(s) in ${report.summary['files']} file(s)\n\n${body}${appliedNote ? `\n\n${appliedNote}` : ''}`, md);
  savedNote(io, flags, saved, root);
  return EXIT.OK;
}

async function cmdTest(argv: string[], io: Io): Promise<number> {
  const { flags } = parse(argv, {
    platform: { type: 'string' }, record: { type: 'string' }, result: { type: 'string' }, by: { type: 'string' }, device: { type: 'string' }, notes: { type: 'string' }, list: { type: 'boolean' },
  }, io.cwd);
  if (flags.help) {
    io.out([
      'bum test [--platform android|ios|web] [--format text|json|md] [--no-save]   Evaluate the device checklist',
      'bum test --list                                                     Show the checks and how to run them',
      `bum test --record DEV-001 --platform android --result pass|fail --by <initials> [--device "Pixel 8, Android 16"] [--notes ...]`,
      `Evidence is stored in ${EVIDENCE_FILE}. Unverified checks exit 3 (missing evidence).`,
    ].join('\n'));
    return EXIT.OK;
  }
  const root = rootOf(flags, io);
  const platformFlag = parsePlatform(flags['platform'] as string | undefined);
  if (platformFlag === null) throw new UsageError('--platform must be android, ios or web');
  if (flags['list']) {
    io.out(flags.format === 'json' ? JSON.stringify(DEVICE_CHECKLIST, null, 2) : DEVICE_CHECKLIST.map((c) => `${c.id} [${c.platforms.join(', ')}] ${c.title}\n    ${c.how}`).join('\n'));
    return EXIT.OK;
  }
  const ev = readEvidence(root);
  if (!ev.ok) { io.err(`${EVIDENCE_FILE}: ${ev.reason}`); return EXIT.ERROR; }

  if (flags['record'] !== undefined) {
    const id = flags['record'] as string;
    const item = DEVICE_CHECKLIST.find((c) => c.id === id);
    if (!item) throw new UsageError(`unknown check "${id}" (see bum test --list)`);
    if (!platformFlag || !item.platforms.includes(platformFlag)) throw new UsageError(`--platform must be one of ${item.platforms.join(', ')} for ${id}`);
    const result = flags['result'] as string | undefined;
    if (result !== 'pass' && result !== 'fail') throw new UsageError('--result must be pass or fail');
    const by = ((flags['by'] as string | undefined) ?? '').trim();
    if (!by) throw new UsageError('--by is required: only results a person verified are recorded');
    if (by.includes('@')) throw new UsageError('--by: use initials or a role, not an e-mail address');
    ev.value.entries.push({ id, platform: platformFlag, result, verifiedBy: by, verifiedAt: io.now().toISOString(), ...(flags['device'] ? { device: flags['device'] as string } : {}), ...(flags['notes'] ? { notes: flags['notes'] as string } : {}) });
    writeEvidence(root, ev.value);
    const entry = ev.value.entries.at(-1)!;
    io.out(flags.format === 'json' ? JSON.stringify({ recorded: entry, evidenceFile: EVIDENCE_FILE }) : `Recorded ${id} (${platformFlag}): ${result} — ${EVIDENCE_FILE}`);
    return EXIT.OK;
  }

  const d = detect(root);
  const web = webUse(root, d);
  const platforms: DevicePlatform[] = platformFlag ? [platformFlag] : detectedPlatforms(d, web);
  if (platforms.length === 0) { io.err('bum test: no android/ or ios/ project, no RevenueCat Web Billing and no web ads found — pass --platform to evaluate the checklist anyway.'); return EXIT.MISSING_EVIDENCE; }
  const items = evaluateChecklist(platforms, ev.value.entries, platforms.includes('web') ? skippedWebChecks(web) : []);
  const n = (s: string) => items.filter((i) => i.status === s).length;
  const status = n('fail') ? 'fail' : n('missing-evidence') ? 'unknown' : 'pass';
  const report = makeReport(io, root, 'monetization-device-test', {
    status,
    summary: { platforms: platforms.join(', '), checks: items.length, pass: n('pass'), fail: n('fail'), missingEvidence: n('missing-evidence') },
    findings: items.filter((i) => i.status !== 'pass').map((i) => ({ id: i.id, severity: i.status === 'fail' ? 'error' : 'warning', title: `${i.title} (${i.platform})`, message: i.status === 'fail' ? `Recorded as failed by ${i.evidence!.verifiedBy}${i.evidence!.notes ? `: ${i.evidence!.notes}` : ''}` : 'Not verified on a device yet (missing evidence).', remediation: i.how })),
    data: { items, evidenceFile: EVIDENCE_FILE },
    limitations: [
      'This command does not run ads or drive a device: results come only from people who ran the checks and recorded them.',
      'Automated tests (fake plugin, mock provider) are not counted as device evidence.',
    ],
  });
  const icon = { pass: '✔', fail: '✖', 'missing-evidence': '?' } as const;
  const text = [`Device checklist: ${status.toUpperCase()} — ${n('pass')} pass, ${n('fail')} fail, ${n('missing-evidence')} missing evidence`, ...items.map((i) => `  ${icon[i.status]} ${i.id} ${i.platform.padEnd(7)} ${i.title}`)].join('\n');
  const md = reportMarkdown(report, 'Device verification');
  const saved = flags.save ? saveReport(root, flags.out, 'device-test', report, md) : [];
  emit(io, flags, report, text, md);
  savedNote(io, flags, saved, root);
  if (status === 'fail') return EXIT.VIOLATION;
  if (status === 'unknown') return EXIT.MISSING_EVIDENCE;
  return EXIT.OK;
}

async function cmdRemoteConfig(argv: string[], io: Io): Promise<number> {
  const { flags } = parse(argv, { config: { type: 'string' }, 'out-file': { type: 'string' } }, io.cwd);
  if (flags.help) { io.out('bum remote-config [--config monetization.config.json] [--out-file remoteconfig.template.json] [--format json]   Writes a template; never publishes.'); return EXIT.OK; }
  const root = rootOf(flags, io);
  const { path, result } = loadConfig(root, flags);
  if (!result.ok) { io.err(`${path}: ${result.reason}`); return result.reason === 'not found' ? EXIT.MISSING_EVIDENCE : EXIT.VIOLATION; }
  const v = validateConfig(stripSchema(result.value));
  if (!v.ok || !v.config) { io.err(`${path} is invalid — run bum validate`); return EXIT.VIOLATION; }
  const template = remoteConfigTemplate(resolveConfig({ config: stripSchema(result.value) as never }).config);
  const outFile = (flags['out-file'] as string | undefined) ?? 'remoteconfig.template.json';
  if (flags.save) writeText(isAbsolute(outFile) ? outFile : join(root, outFile), JSON.stringify(template, null, 2) + '\n');
  if (flags.format === 'json') io.out(JSON.stringify(template, null, 2));
  else {
    const n = Object.keys(template.parameterGroups['universal_monetization']!.parameters).length;
    io.out(`${flags.save ? `Wrote ${outFile}` : 'Template (not saved)'}: ${n} parameters in group "universal_monetization", defaults = current config.`);
    io.out('Publish only after review, in the owner\'s Firebase project: add {"remoteconfig": {"template": "' + outFile + '"}} to firebase.json, then `firebase deploy --only remoteconfig`.');
    io.out('Note: deploying a template replaces the project\'s whole Remote Config — merge with existing parameters first.');
  }
  return EXIT.OK;
}

async function cmdReport(argv: string[], io: Io): Promise<number> {
  const { flags } = parse(argv, {
    'revenue-file': { type: 'string' }, revenue: { type: 'string' }, 'iap-revenue': { type: 'string' }, 'iap-export': { type: 'string' },
    cost: { type: 'string' }, 'cost-report': { type: 'string' }, target: { type: 'string' }, currency: { type: 'string' }, metrics: { type: 'string' },
    'print-sql': { type: 'boolean' }, dataset: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' },
  }, io.cwd);
  if (flags.help) {
    io.out([
      'bum report (--revenue-file admob-report.json|bigquery-rows.json | --revenue N) [--iap-revenue N | --iap-export reports/monetization-revenue-export.json] (--cost N | --cost-report .cost/reports/latest.json) [--target 130] [--metrics metrics.json]',
      '  --iap-export reads the saved `bum revenue-export` report: monthly IAP net after refunds and estimated store fees, by country and month.',
      'bum report --print-sql --dataset project-id.analytics_123 --from YYYY-MM-DD --to YYYY-MM-DD   Prints BigQuery SQL; runs nothing.',
      'Reads local files only: no reporting API is called.',
    ].join('\n'));
    return EXIT.OK;
  }
  if (flags['print-sql']) {
    const { dataset, from, to } = flags as Record<string, string | undefined>;
    if (!dataset || !from || !to) throw new UsageError('--print-sql needs --dataset, --from and --to');
    let sql: string;
    try { sql = bigQueryAdRevenueSql(dataset, from, to); } catch (e) { throw new UsageError((e as Error).message); }
    io.out(flags.format === 'json' ? JSON.stringify({ sql }) : sql);
    return EXIT.OK;
  }
  const root = rootOf(flags, io);
  const limitations: string[] = ['Reads local export files only; no AdMob, Firebase or BigQuery API was called.'];

  let summary: RevenueSummary | null = null;
  let revenueSource = 'manual';
  let revenueBasis: string = 'assumed';
  let adRevenue = num(flags, 'revenue');
  if (flags['revenue-file']) {
    const file = readJsonFile(join(root, flags['revenue-file'] as string));
    if (!file.ok) { io.err(`--revenue-file: ${file.reason}`); return EXIT.MISSING_EVIDENCE; }
    const parsed = parseRevenueFile(file.value);
    if (!parsed.ok) { io.err(`--revenue-file: ${parsed.reason}`); return EXIT.MISSING_EVIDENCE; }
    const s = summarizeRevenue(parsed.value.rows);
    if (!s.ok) { io.err(`--revenue-file: ${s.reason}`); return EXIT.MISSING_EVIDENCE; }
    summary = s.value;
    revenueSource = parsed.value.source;
    revenueBasis = parsed.value.basis;
    adRevenue = summary.monthlyEstimate;
    if (summary.spanDays < 28) limitations.push(`Revenue covers ${summary.spanDays} day(s); the monthly figure is extrapolated to 30 days.`);
    if (summary.daysWithData < summary.spanDays) limitations.push(`${summary.spanDays - summary.daysWithData} day(s) in the range have no rows.`);
    if (revenueBasis === 'estimated') limitations.push('Ad earnings are estimates until the monthly payment is finalised (spec §10.2).');
  } else if (adRevenue !== undefined) {
    limitations.push('Ad revenue is a user-supplied monthly figure.');
  }
  if (adRevenue === undefined) {
    io.err('bum report: need --revenue-file (AdMob network report or BigQuery rows) or --revenue N.');
    return EXIT.MISSING_EVIDENCE;
  }
  if (flags['iap-revenue'] !== undefined && flags['iap-export'] !== undefined) throw new UsageError('pass either --iap-revenue or --iap-export, not both');
  let iapExport: IapExport | null = null;
  if (flags['iap-export']) {
    const f = readJsonFile(join(root, flags['iap-export'] as string));
    if (!f.ok) { io.err(`--iap-export: ${f.reason}`); return EXIT.MISSING_EVIDENCE; }
    const r = readIapExport(f.value);
    if ('error' in r) { io.err(`--iap-export: ${r.error}`); return EXIT.MISSING_EVIDENCE; }
    iapExport = r;
  }
  let iap = num(flags, 'iap-revenue') ?? 0;
  if (iap > 0) limitations.push('In-app purchase revenue is a user-supplied monthly net figure (after store fees).');

  const loaded = loadCost(root, flags, limitations);
  if ('error' in loaded) { io.err(loaded.error); return EXIT.MISSING_EVIDENCE; }
  if (loaded.cost === undefined) {
    io.err('bum report: need --cost N or a cost-optimizer report at .cost/reports/latest.json.');
    return EXIT.MISSING_EVIDENCE;
  }
  const currency = summary?.currency ?? (flags['currency'] as string | undefined) ?? loaded.currency ?? 'KRW';
  const costCurrency = loaded.currency ?? (flags['currency'] as string | undefined) ?? currency;
  if (costCurrency !== currency) {
    io.err(`bum report: revenue is in ${currency} but cost is in ${costCurrency}; no currency conversion is done. Pass --cost in ${currency}.`);
    return EXIT.MISSING_EVIDENCE;
  }
  let iapData: Record<string, unknown> | null = null;
  if (iapExport) {
    const m = iapMonthly(iapExport, currency);
    if ('error' in m) { io.err(`--iap-export: ${m.error}`); return EXIT.MISSING_EVIDENCE; }
    iap = m.monthly;
    // The weaker basis wins: IAP net carries an estimated store fee, so the total is never more than estimated.
    revenueBasis = weakerBasis(revenueBasis, 'estimated');
    iapData = { source: 'revenuecat-webhook-export', basis: 'estimate', monthlyNet: m.monthly, currency, refunded: m.refunded, from: iapExport.from, to: iapExport.to, sandboxExcluded: iapExport.sandboxExcluded, byCountry: iapExport.byCountry, byMonth: iapExport.byMonth, payout: { value: null, basis: 'unknown' } };
    limitations.push(
      `In-app purchase revenue comes from RevenueCat webhook events ${iapExport.from} → ${iapExport.to}: net after refunds, with the store fee estimated from the take-home share; the store payout is unknown.`,
      'Missed webhook deliveries make the IAP figures low. SANDBOX purchases are not counted.',
      ...(m.note ? [m.note] : []),
    );
  }
  const net = Math.round((adRevenue + iap) * 100) / 100;
  const target = num(flags, 'target') ?? 130;
  const result = computeCostRecovery({ monthlyNetRevenue: net, monthlyCost: loaded.cost, targetRatio: target });
  const optimizedCost = loaded.external?.monthlyOptimized ?? null;
  const withSavings = optimizedCost !== null && optimizedCost < loaded.cost ? computeCostRecovery({ monthlyNetRevenue: net, monthlyCost: optimizedCost, targetRatio: target }) : null;

  let recommendations = null;
  if (flags['metrics']) {
    const m = readJsonFile(join(root, flags['metrics'] as string));
    if (!m.ok) { io.err(`--metrics: ${m.reason}`); return EXIT.MISSING_EVIDENCE; }
    recommendations = recommendPolicy({ ...(m.value as Omit<RecommendationInput, 'monthlyNetRevenue' | 'monthlyCost'>), monthlyNetRevenue: net, monthlyCost: loaded.cost, targetRatio: target });
  } else {
    limitations.push('No --metrics given: no policy recommendation (needs 7/30-day retention, complaint and error metrics; spec §10.4).');
  }

  const report = makeReport(io, root, 'monetization-revenue-report', {
    status: result.status === 'below_break_even' ? 'warning' : 'pass',
    summary: {
      currency, monthlyNetRevenue: net, monthlyAdRevenue: adRevenue, monthlyIapRevenue: iap, revenueSource, revenueBasis,
      ...(iapData ? { iapRevenueSource: 'revenuecat-webhook-export', iapRevenueBasis: 'estimate', monthlyIapRefunded: iapData['refunded'] as number | null } : {}),
      monthlyCost: loaded.cost, costBasis: loaded.basis, ratio: result.ratio, targetRatio: target, status: result.status,
      ratioWithCostSavings: withSavings?.ratio ?? null,
    },
    data: { revenue: summary, ...(iapData ? { iap: iapData } : {}), result, costOptimizer: loaded.external, withCostSavings: withSavings, recommendations },
    limitations,
  });
  const fmt = (n: number) => n.toLocaleString('en-US');
  const lines = [
    `Cost recovery: ${result.ratio === null ? 'n/a (no cost)' : `${result.ratio}%`} (target ${target}%) — ${result.status}`,
    `  Net revenue / month   ${fmt(net)} ${currency} (ads ${fmt(adRevenue)}${iap ? `, IAP ${fmt(iap)}` : ''}; ${revenueSource}, ${revenueBasis})`,
    `  Operating cost        ${fmt(loaded.cost)} ${currency} (${loaded.basis})`,
    ...(summary ? [`  Period                ${summary.from} → ${summary.to} (${summary.spanDays} days), ${fmt(summary.impressions)} impressions, eCPM ${summary.ecpm ?? 'n/a'}`,
      ...summary.byFormat.map((f) => `    ${f.format.padEnd(22)} ${fmt(f.earnings)} ${currency} · ${fmt(f.impressions)} imp`)] : []),
    ...(withSavings ? [`  With cost-optimizer savings (${fmt(optimizedCost!)} ${currency}): ${withSavings.ratio}% — ${withSavings.status}`] : []),
    ...(recommendations ? ['Recommendations:', ...recommendations.map((r) => `  - ${r.action}${r.target ? ` [${r.target}]` : ''}: ${r.reason}${r.requiresApproval ? ' (requires approval)' : ''}`)] : []),
  ];
  const md = reportMarkdown(report, 'Revenue & operating cost report', summary
    ? `## Revenue by format\n\n| Format | Earnings | Impressions | eCPM |\n| --- | --- | --- | --- |\n${summary.byFormat.map((f) => `| ${f.format} | ${f.earnings} | ${f.impressions} | ${f.ecpm ?? '—'} |`).join('\n')}\n`
    : '');
  const saved = flags.save ? saveReport(root, flags.out, 'revenue-report', report, md) : [];
  emit(io, flags, report, lines.join('\n'), md);
  savedNote(io, flags, saved, root);
  return EXIT.OK;
}

const BASIS_ORDER = ['fixture', 'unknown', 'assumed', 'estimated', 'measured', 'confirmed'];
function weakerBasis(a: string, b: string): string {
  const ia = BASIS_ORDER.indexOf(a); const ib = BASIS_ORDER.indexOf(b);
  return (ia === -1 ? 'unknown' : ia <= ib ? a : b);
}

interface IapExport {
  from: string; to: string; sandboxExcluded: number;
  monthlyNetUsd: number | null;
  byCurrency: Array<{ currency: string; refunded: { value: number | null }; net: { value: number | null } }>;
  refundedUsd: number | null;
  byCountry: unknown; byMonth: unknown;
}

/** A saved `bum revenue-export` report → the figures `bum report` needs. Anything else is refused, never read as 0. */
function readIapExport(v: unknown): IapExport | { error: string } {
  const o = (x: unknown) => (typeof x === 'object' && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
  const j = o(v); const tool = o(j['tool']); const sum = o(j['summary']); const data = o(j['data']);
  if (j['reportType'] !== 'monetization-revenue-export' || tool['name'] !== 'brilliance-universal-monetization') return { error: 'not a `bum revenue-export` report' };
  const from = sum['from']; const to = sum['to'];
  if (j['status'] !== 'pass' || typeof from !== 'string' || typeof to !== 'string') return { error: 'the export has no production purchase or refund: IAP revenue is unknown, not 0' };
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const byCurrency = Array.isArray(data['byCurrency']) ? (data['byCurrency'] as unknown[]).map((c) => {
    const r = o(c);
    return { currency: String(r['currency']), refunded: { value: n(o(r['refunded'])['value']) }, net: { value: n(o(r['net'])['value']) } };
  }) : [];
  return { from, to, sandboxExcluded: n(sum['sandboxExcluded']) ?? 0, monthlyNetUsd: n(sum['monthlyNetUsd']), byCurrency, refundedUsd: n(o(o(data['usd'])['refunded'])['value']), byCountry: data['byCountry'] ?? [], byMonth: data['byMonth'] ?? [] };
}

/** Monthly IAP net in the report currency. No conversion: USD uses RevenueCat's own conversion, any other currency must be the only one. */
function iapMonthly(e: IapExport, currency: string): { monthly: number; refunded: number | null; note?: string } | { error: string } {
  const round = (x: number) => Math.round(x * 100) / 100;
  const days = (Date.parse(e.to) - Date.parse(e.from)) / 86_400_000;
  if (currency === 'USD') {
    if (e.monthlyNetUsd === null) return { error: 'the USD net is unknown (a transaction lacks a price or take-home share, or the export covers less than a day)' };
    const multi = e.byCurrency.length > 1 || (e.byCurrency[0] && e.byCurrency[0].currency !== 'USD');
    return { monthly: e.monthlyNetUsd, refunded: e.refundedUsd === null || !(days >= 1) ? null : round((e.refundedUsd / days) * 30), ...(multi ? { note: 'Purchases in other currencies are counted with RevenueCat\'s USD conversion (estimate).' } : {}) };
  }
  if (e.byCurrency.length !== 1 || e.byCurrency[0]!.currency !== currency) {
    return { error: `the export has purchases in ${e.byCurrency.map((c) => c.currency).join(', ') || 'no currency'}, the report is in ${currency}; no conversion is done. Use --currency USD with USD cost, or --iap-revenue N.` };
  }
  const c = e.byCurrency[0]!;
  if (c.net.value === null || !(days >= 1)) return { error: `the ${currency} net is unknown (a transaction lacks a price or take-home share, or the export covers less than a day)` };
  return { monthly: round((c.net.value / days) * 30), refunded: c.refunded.value === null ? null : round((c.refunded.value / days) * 30) };
}

async function cmdEconomics(argv: string[], io: Io): Promise<number> {
  const { flags } = parse(argv, {
    users: { type: 'string' }, apppilot: { type: 'string' }, 'ad-revenue': { type: 'string' }, 'revenue-file': { type: 'string' },
    'subscription-revenue': { type: 'string' }, 'other-revenue': { type: 'string' }, 'ai-cost': { type: 'string' }, 'cost-report': { type: 'string' },
    dau: { type: 'string' }, 'other-cost': { type: 'string' }, units: { type: 'string' }, 'cost-per-unit': { type: 'string' },
    tiers: { type: 'string' }, config: { type: 'string' }, currency: { type: 'string' }, target: { type: 'string' },
  }, io.cwd);
  if (flags.help) {
    io.out([
      'bum economics (--users MAU | --apppilot metrics.json) (--ad-revenue N | --revenue-file admob.json) [--subscription-revenue N] [--other-revenue N]',
      '              (--ai-cost N | --cost-report .cost/reports/latest.json --dau N) [--other-cost N] [--units N | --cost-per-unit N]',
      '              [--tiers tiers.json] [--config monetization.config.json] [--currency USD] [--target 130]',
      'Per-user AI cost versus revenue. Monthly net figures; no currency conversion. Recommends cost reductions only, never more ads.',
      'tiers.json: [{"id":"free","users":900,"monthlyNetRevenue":45,"monthlyUnits":12000}, …]',
    ].join('\n'));
    return EXIT.OK;
  }
  const root = rootOf(flags, io);
  const limitations: string[] = ['Reads local files only; no AppPilot, cost-optimizer, store or ad-network API was called.'];
  const fileAt = (p: string) => readJsonFile(isAbsolute(p) ? p : join(root, p));
  const missing = (msg: string) => { io.err(`bum economics: ${msg}`); return EXIT.MISSING_EVIDENCE; };

  let metrics: AppPilotMetrics | null = null;
  if (flags['apppilot']) {
    const f = fileAt(flags['apppilot'] as string);
    if (!f.ok) return missing(`--apppilot: ${f.reason}`);
    const p = parseAppPilotMetrics(f.value);
    if (!p.ok) return missing(`--apppilot: ${p.reason}`);
    metrics = p.value;
    limitations.push(`AppPilot metrics as of ${metrics.asOf}; their revenue and cost are taken as the last 30 days.`);
  }
  let currency = flags['currency'] as string | undefined;
  const sameCurrency = (c: string, what: string): string | null => {
    if (currency === undefined) { currency = c; return null; }
    return currency === c ? null : `${what} is in ${c} but other figures are in ${currency}; no currency conversion is done.`;
  };

  const users = num(flags, 'users') ?? metrics?.values.mau ?? undefined;
  if (users === undefined) return missing(metrics ? 'AppPilot did not collect MAU (null); pass --users.' : 'need --users (MAU) or --apppilot metrics.json.');

  let adRevenue = num(flags, 'ad-revenue');
  let revenueSource = 'manual';
  if (adRevenue === undefined && flags['revenue-file']) {
    const f = fileAt(flags['revenue-file'] as string);
    if (!f.ok) return missing(`--revenue-file: ${f.reason}`);
    const parsed = parseRevenueFile(f.value);
    if (!parsed.ok) return missing(`--revenue-file: ${parsed.reason}`);
    const s = summarizeRevenue(parsed.value.rows);
    if (!s.ok) return missing(`--revenue-file: ${s.reason}`);
    const err = sameCurrency(s.value.currency, 'Ad revenue');
    if (err) return missing(err);
    adRevenue = s.value.monthlyEstimate;
    revenueSource = parsed.value.source;
    if (s.value.spanDays < 28) limitations.push(`Ad revenue covers ${s.value.spanDays} day(s); the monthly figure is extrapolated to 30 days.`);
  }
  const subscription = num(flags, 'subscription-revenue') ?? 0;
  const otherRevenue = num(flags, 'other-revenue') ?? 0;
  if (adRevenue === undefined && metrics?.values.revenueUsd != null && subscription === 0 && otherRevenue === 0) {
    const err = sameCurrency('USD', 'AppPilot revenue');
    if (err) return missing(err);
    adRevenue = metrics.values.revenueUsd;
    revenueSource = 'apppilot';
    limitations.push('AppPilot revenueUsd is used as total revenue and treated as ad revenue; split it with --ad-revenue and --subscription-revenue for tier figures.');
  }
  if (adRevenue === undefined && subscription === 0 && otherRevenue === 0) {
    return missing('need revenue: --ad-revenue N, --revenue-file, --subscription-revenue N, or AppPilot revenueUsd.');
  }

  let aiCost = num(flags, 'ai-cost');
  let costSource = 'manual';
  let costBasis = 'assumed';
  let external: ExternalAiCost | null = null;
  if (aiCost === undefined && flags['cost-report']) {
    const dau = num(flags, 'dau') ?? metrics?.values.dau ?? undefined;
    if (dau === undefined) return missing('--cost-report needs --dau (the cost-optimizer scenario to read); its headline cost is for its first scenario only.');
    const f = fileAt(flags['cost-report'] as string);
    if (!f.ok) return missing(`--cost-report: ${f.reason}`);
    const p = aiCostFromCostOptimizerSimulation(f.value, dau);
    if (!p.ok) return missing(`--cost-report: ${p.reason}`);
    const err = sameCurrency(p.value.currency, 'AI cost');
    if (err) return missing(err);
    external = p.value;
    aiCost = p.value.monthlyAiCost;
    costSource = 'brilliance-cost-optimizer';
    costBasis = p.value.basis;
    limitations.push(`AI cost from the cost-optimizer ${p.value.sourceVersion} simulation at DAU ${dau} (base level, ${p.value.lines.length} AI line(s), basis: ${p.value.basis}).`);
  }
  if (aiCost === undefined && metrics?.values.estimatedCostUsd != null) {
    const err = sameCurrency('USD', 'AppPilot cost');
    if (err) return missing(err);
    aiCost = metrics.values.estimatedCostUsd;
    costSource = 'apppilot';
    costBasis = 'estimated';
    limitations.push('AI cost is AppPilot estimatedCostUsd (an estimate, and it may include non-AI cost).');
  }
  if (aiCost === undefined) return missing('need AI cost: --ai-cost N, --cost-report with --dau, or AppPilot estimatedCostUsd.');
  currency ??= 'USD';

  let units = num(flags, 'units');
  if (units === undefined && metrics?.values.aiCalls != null) {
    units = metrics.values.aiCalls;
    limitations.push('AI units are AppPilot aiCalls (one call = one unit).');
  }

  let tiers: TierUsageInput[] | undefined;
  if (flags['tiers']) {
    const f = fileAt(flags['tiers'] as string);
    if (!f.ok) return missing(`--tiers: ${f.reason}`);
    if (!Array.isArray(f.value) || !f.value.every((t) => typeof t === 'object' && t !== null && typeof (t as TierUsageInput).id === 'string' && typeof (t as TierUsageInput).users === 'number' && typeof (t as TierUsageInput).monthlyNetRevenue === 'number')) {
      return missing('--tiers must be an array of {id, users, monthlyNetRevenue, monthlyUnits?, monthlyAiCost?}');
    }
    tiers = f.value as TierUsageInput[];
  }

  let freeTier: FreeTierLimits | undefined;
  const { path: cfgPath, result: cfg } = loadConfig(root, flags);
  if (cfg.ok) {
    const ai = (cfg.value as { ai?: { enabled?: boolean; freeTier?: string; tiers?: { id: string; dailyQuota: number | null; monthlyQuota: number | null }[]; rewardedTopUp?: { enabled?: boolean; unitsPerAd?: number; maxPerDay?: number } } }).ai;
    const free = ai?.enabled ? ai.tiers?.find((t) => t.id === ai.freeTier) : undefined;
    if (free) {
      const top = ai!.rewardedTopUp;
      freeTier = { id: free.id, dailyQuota: free.dailyQuota ?? null, monthlyQuota: free.monthlyQuota ?? null, topUpUnitsPerDay: top?.enabled ? (top.unitsPerAd ?? 0) * (top.maxPerDay ?? 0) : 0 };
    } else {
      limitations.push(`${cfgPath} has no enabled ai section: free-tier exposure is not computed.`);
    }
  } else {
    limitations.push(`${cfgPath}: ${cfg.reason}; free-tier exposure is not computed.`);
  }
  if (!tiers) limitations.push('No --tiers given: no per-tier margin.');

  let result: UnitEconomicsResult;
  try {
    result = computeUnitEconomics({
      currency, monthlyActiveUsers: users, monthlyAdRevenue: adRevenue ?? 0, monthlySubscriptionRevenue: subscription, monthlyOtherRevenue: otherRevenue,
      monthlyAiCost: aiCost, monthlyOtherCost: num(flags, 'other-cost') ?? 0, monthlyAiUnits: units, costPerUnit: num(flags, 'cost-per-unit'),
      tiers, freeTier, targetRatio: num(flags, 'target'),
    });
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
  if (result.costPerUnit === null) limitations.push('No --units or --cost-per-unit: cost per unit and the free-tier worst case are not computed.');

  const losing = result.tiers.some((t) => t.id !== freeTier?.id && t.monthlyMargin !== null && t.monthlyMargin < 0);
  const warn = result.recovery.status === 'below_break_even' || losing || result.freeTier?.covered === false || (result.freeTier !== null && result.freeTier.maxUnitsPerUser === null);
  const report = makeReport(io, root, 'monetization-unit-economics', {
    status: warn ? 'warning' : 'pass',
    summary: {
      currency, users, monthlyRevenue: result.monthlyRevenue, monthlyCost: result.monthlyCost, arpu: result.arpu, aiCostPerUser: result.aiCostPerUser,
      marginPerUser: result.marginPerUser, aiCostShare: result.aiCostShare, recoveryRatio: result.recovery.ratio, recoveryStatus: result.recovery.status,
      freeTierCovered: result.freeTier?.covered ?? null, revenueSource, costSource, costBasis,
    },
    data: { result, apppilot: metrics, costOptimizer: external },
    limitations,
  });
  const v = (n: number | null) => (n === null ? 'n/a' : `${n} ${currency}`);
  const lines = [
    `Unit economics (${users} MAU): ARPU ${v(result.arpu)} · AI cost/user ${v(result.aiCostPerUser)} · margin/user ${v(result.marginPerUser)}`,
    `  Revenue ${result.monthlyRevenue} ${currency} (${revenueSource}) · cost ${result.monthlyCost} ${currency} (AI ${aiCost}, ${costSource}, ${costBasis})`,
    `  Cost recovery ${result.recovery.ratio === null ? 'n/a' : `${result.recovery.ratio}%`} (target ${result.recovery.targetRatio}%) — ${result.recovery.status}${result.aiCostShare === null ? '' : ` · AI share of revenue ${Math.round(result.aiCostShare * 100)}%`}`,
    ...(result.costPerUnit === null ? [] : [`  Cost per AI unit ${result.costPerUnit} ${currency}`]),
    ...result.tiers.map((t) => `    ${t.id.padEnd(12)} ${t.users} users · revenue/user ${v(t.revenuePerUser)} · AI/user ${v(t.aiCostPerUser)} · margin ${v(t.monthlyMargin)}`),
    ...(result.freeTier ? [`  Free tier "${result.freeTier.id}": max ${result.freeTier.maxUnitsPerUser ?? 'unbounded'} units/user/month, worst case ${v(result.freeTier.worstCaseCostPerUser)} vs revenue/user ${v(result.freeTier.revenuePerUser)}`] : []),
    ...(result.recommendations.length ? ['Recommendations (cost side only):', ...result.recommendations.map((r) => `  - ${r.action}${r.target ? ` [${r.target}]` : ''}: ${r.reason}${r.requiresApproval ? ' (requires approval)' : ''}`)] : []),
  ];
  const md = reportMarkdown(report, 'AI unit economics', result.tiers.length
    ? `## Tiers\n\n| Tier | Users | Revenue/user | AI cost/user | Monthly margin |\n| --- | --- | --- | --- | --- |\n${result.tiers.map((t) => `| ${t.id} | ${t.users} | ${t.revenuePerUser ?? '—'} | ${t.aiCostPerUser ?? '—'} | ${t.monthlyMargin ?? '—'} |`).join('\n')}\n`
    : '');
  const saved = flags.save ? saveReport(root, flags.out, 'unit-economics', report, md) : [];
  emit(io, flags, report, lines.join('\n'), md);
  savedNote(io, flags, saved, root);
  return EXIT.OK;
}

async function cmdOptimize(argv: string[], io: Io): Promise<number> {
  const { flags } = parse(argv, { report: { type: 'string' }, metrics: { type: 'string' }, config: { type: 'string' }, 'template-out': { type: 'string' } }, io.cwd);
  if (flags.help) {
    io.out('bum optimize --metrics metrics.json [--report reports/revenue-report.json] [--config monetization.config.json] [--template-out remoteconfig.proposal.json]\nProposes reductions only. Nothing is applied or published; any increase needs administrator approval.');
    return EXIT.OK;
  }
  const root = rootOf(flags, io);
  const reportPath = (flags['report'] as string | undefined) ?? join(flags.out, 'revenue-report.json');
  const rep = readJsonFile(isAbsolute(reportPath) ? reportPath : join(root, reportPath));
  if (!rep.ok) { io.err(`${reportPath}: ${rep.reason} — run bum report first`); return EXIT.MISSING_EVIDENCE; }
  const r = rep.value as Partial<Report>;
  const sum = r.summary ?? {};
  if (r.reportType !== 'monetization-revenue-report' || typeof sum['monthlyNetRevenue'] !== 'number' || typeof sum['monthlyCost'] !== 'number') {
    io.err(`${reportPath}: not a bum revenue report`);
    return EXIT.MISSING_EVIDENCE;
  }
  if (!flags['metrics']) { io.err('bum optimize: --metrics is required (7/30-day retention, complaints, errors; spec §10.4). Without it the policy stays as it is.'); return EXIT.MISSING_EVIDENCE; }
  const m = readJsonFile(join(root, flags['metrics'] as string));
  if (!m.ok) { io.err(`--metrics: ${m.reason}`); return EXIT.MISSING_EVIDENCE; }
  const { path, result: cfg } = loadConfig(root, flags);
  if (!cfg.ok) { io.err(`${path}: ${cfg.reason}`); return cfg.reason === 'not found' ? EXIT.MISSING_EVIDENCE : EXIT.VIOLATION; }
  if (!validateConfig(stripSchema(cfg.value)).ok) { io.err(`${path} is invalid — run bum validate`); return EXIT.VIOLATION; }
  const config = resolveConfig({ config: stripSchema(cfg.value) as never }).config;

  const target = typeof sum['targetRatio'] === 'number' ? sum['targetRatio'] : 130;
  const recs = recommendPolicy({ ...(m.value as Omit<RecommendationInput, 'monthlyNetRevenue' | 'monthlyCost'>), monthlyNetRevenue: sum['monthlyNetRevenue'], monthlyCost: sum['monthlyCost'], targetRatio: target });
  const proposal = proposeOptimization(config, recs);

  const templateOut = flags['template-out'] as string | undefined;
  const written: string[] = [];
  if (templateOut && proposal.changes.length > 0) {
    const tpl = remoteConfigTemplate(config);
    const params = tpl.parameterGroups['universal_monetization']!.parameters;
    for (const c of proposal.changes) params[c.key]!.defaultValue.value = c.to;
    const p = isAbsolute(templateOut) ? templateOut : join(root, templateOut);
    writeText(p, JSON.stringify(tpl, null, 2) + '\n');
    written.push(p);
  }
  const report = makeReport(io, root, 'monetization-optimization', {
    status: proposal.approvals.length > 0 || proposal.manual.length > 0 ? 'warning' : 'pass',
    summary: { recommendations: recs.length, remoteChanges: proposal.changes.length, manualActions: proposal.manual.length, approvalsRequired: proposal.approvals.length, applied: false },
    data: { source: reportPath, recommendations: recs, changes: proposal.changes, manual: proposal.manual, approvals: proposal.approvals },
    decision: { releaseBlocked: false, requiresReview: proposal.changes.length + proposal.manual.length + proposal.approvals.length > 0 },
    limitations: [
      'Nothing was applied or published. Remote Config changes take effect only when a person publishes them.',
      'Only reductions are proposed as values; increases in ad load always need administrator approval (spec §10.4).',
      'Rules are deterministic thresholds, not a learned model.',
    ],
  });
  const lines = [
    `Recommendations: ${recs.map((x) => x.action).join(', ')}`,
    ...(proposal.changes.length ? ['Remote Config changes (reduce only — review, then publish yourself):', ...proposal.changes.map((c) => `  ${c.key}: ${c.from} → ${c.to}  (${c.action})`)] : ['No Remote Config change proposed.']),
    ...proposal.manual.map((a) => `Manual: ${a.action}${a.target ? ` [${a.target}]` : ''} — ${a.suggestion}`),
    ...proposal.approvals.map((a) => `Needs approval: ${a.reason}. ${a.suggestion}`),
  ];
  const md = reportMarkdown(report, 'Policy optimisation proposal (not applied)', proposal.changes.length
    ? `## Remote Config changes\n\n| Key | Current | Proposed | Why |\n| --- | --- | --- | --- |\n${proposal.changes.map((c) => `| ${c.key} | ${c.from} | ${c.to} | ${c.reason} |`).join('\n')}\n`
    : '');
  if (flags.save) written.push(...saveReport(root, flags.out, 'optimization-proposal', report, md));
  emit(io, flags, report, lines.join('\n'), md);
  savedNote(io, flags, written, root);
  return EXIT.OK;
}

async function cmdUpdate(argv: string[], io: Io): Promise<number> {
  const { flags } = parse(argv, { config: { type: 'string' }, template: { type: 'string' }, apply: { type: 'boolean' } }, io.cwd);
  if (flags.help) {
    io.out('bum update [--config monetization.config.json] [--template remoteconfig.template.json] [--apply]\nLocal check against this CLI\'s release set (no registry query). --apply only migrates the config file; it never installs packages.');
    return EXIT.OK;
  }
  const root = rootOf(flags, io);
  const configPath = (flags['config'] as string | undefined) ?? 'monetization.config.json';
  const check = checkForUpdates(root, configPath, (flags['template'] as string | undefined) ?? 'remoteconfig.template.json');
  if (!exists(join(root, 'package.json')) && check.config === null) {
    io.err('bum update: no package.json or monetization config found.');
    return EXIT.MISSING_EVIDENCE;
  }
  let applied = false;
  if (flags['apply'] && check.config?.status === 'migrated') {
    writeText(isAbsolute(configPath) ? configPath : join(root, configPath), JSON.stringify(check.config.config, null, 2) + '\n');
    applied = true;
    check.findings = check.findings.filter((f) => f.id !== 'UPD-004');
  }
  const status = statusFromFindings(check.findings);
  const report = makeReport(io, root, 'monetization-update', {
    status,
    summary: {
      packages: check.packages.length,
      olderPackages: check.packages.filter((p) => p.state === 'older').length,
      configStatus: check.config ? (applied ? 'migrated (applied)' : check.config.status) : 'not found',
      remoteTemplate: check.remoteTemplate ? (check.remoteTemplate.missingKeys.length + check.remoteTemplate.unknownKeys.length === 0 ? 'current' : 'stale') : 'not found',
      configApplied: applied,
    },
    findings: check.findings,
    data: { packages: check.packages, config: check.config ? { ...check.config, config: undefined } : null, remoteTemplate: check.remoteTemplate },
    limitations: [
      'Compares with the versions bundled with this CLI; the npm registry was not queried.',
      'Never installs or upgrades packages. Review CHANGELOG.md before updating.',
    ],
  });
  const text = [
    ...check.packages.map((p) => `  ${p.state === 'current' ? '✔' : p.state === 'older' ? '↑' : p.state === 'newer' ? '!' : '?'} ${p.name} ${p.installed ?? p.declared} (this CLI: ${p.available})`),
    `Config: ${check.config ? `${check.config.path} — ${applied ? 'migrated and written' : check.config.status}${check.config.notes.length ? ` (${check.config.notes.join('; ')})` : ''}` : 'not found'}`,
    ...(check.remoteTemplate ? [`Remote Config template: ${report.summary['remoteTemplate']}`] : []),
    ...check.findings.map((f) => `${f.severity === 'error' ? '✖' : '⚠'} ${f.id} ${f.title}: ${f.message}${f.remediation ? `\n    → ${f.remediation}` : ''}`),
    ...(check.findings.length === 0 ? ['Up to date with this CLI.'] : []),
  ].join('\n');
  const saved = flags.save ? saveReport(root, flags.out, 'update-check', report) : [];
  emit(io, flags, report, text, reportMarkdown(report, 'Update check'));
  savedNote(io, flags, saved, root);
  return status === 'fail' ? EXIT.VIOLATION : EXIT.OK;
}

async function cmdDisable(argv: string[], io: Io): Promise<number> {
  const { flags } = parse(argv, { apply: { type: 'boolean' }, config: { type: 'string' } }, io.cwd);
  if (flags.help) { io.out('bum disable [--apply] [--config path]   Sets "enabled": false. Dry run unless --apply.'); return EXIT.OK; }
  const root = rootOf(flags, io);
  const { path, result } = loadConfig(root, flags);
  if (!result.ok) { io.err(`${path}: ${result.reason}`); return EXIT.MISSING_EVIDENCE; }
  const doc = result.value as Record<string, unknown>;
  if (doc['enabled'] === false) { io.out(`${path}: ads are already disabled.`); return EXIT.OK; }
  if (!flags['apply']) {
    io.out(`Dry run: would set "enabled": false in ${path}. Re-run with --apply.`);
    io.out('For an immediate fleet-wide stop without a release, set the Remote Config key monetization_kill_switch = true.');
    return EXIT.OK;
  }
  writeText(isAbsolute(path) ? path : join(root, path), JSON.stringify({ ...doc, enabled: false }, null, 2) + '\n');
  io.out(`${path}: "enabled" set to false.`);
  return EXIT.OK;
}

const EVIDENCE_FINDING = { policy: 'EVD-001', consent: 'EVD-002', entitlement: 'EVD-003', device: 'EVD-004', provider: 'EVD-005' } as const;

async function cmdEvidence(argv: string[], io: Io): Promise<number> {
  const { flags } = parse(argv, { platform: { type: 'string' }, 'run-id': { type: 'string' }, 'project-id': { type: 'string' } }, io.cwd);
  if (flags.help) {
    io.out([
      'bum evidence [--platform android|ios|web] [--project-id id] [--run-id id] [--format text|json|md] [--out reports] [--no-save]',
      'Collects what is actually known: static policy audit, device checks recorded with `bum test --record`, detected SDKs.',
      'Nothing is run on a device or against a provider; unrecorded checks are not-run (exit 3), never pass.',
      'Writes reports/monetization-evidence.{json,md} and a BADS envelope reports/monetization-evidence.bads.json.',
    ].join('\n'));
    return EXIT.OK;
  }
  const root = rootOf(flags, io);
  const platformFlag = parsePlatform(flags['platform'] as string | undefined);
  if (platformFlag === null) throw new UsageError('--platform must be android, ios or web');
  const r = collectEvidence(root, platformFlag);
  if ('error' in r) { io.err(r.error); return EXIT.ERROR; }
  const limitations = [
    'Aggregates local evidence only: no ad network, store, RevenueCat or Firebase API was called and no device was driven.',
    'not-run and unknown are not passes: a release gate must treat them as blocking or ask a person.',
  ];
  const report = makeReport(io, root, 'monetization-evidence', {
    status: r.status,
    summary: Object.fromEntries(r.sections.map((s) => [s.id, s.status])),
    findings: r.sections.filter((s) => s.status !== 'pass').map((s) => ({ id: EVIDENCE_FINDING[s.id], severity: s.status === 'fail' ? 'error' : 'warning', title: `${s.id}: ${s.status}`, message: s.limitations[0] ?? s.status, remediation: s.id === 'provider' ? 'Verify with a sandbox account and record the device checks.' : 'Run the checks on a device and record them with `bum test --record`.' })),
    data: { sections: r.sections, platforms: r.platforms, inputs: r.inputs },
    limitations,
  });
  const g = gitState(root);
  const commit = report.project.commit;
  const envelope: BadsEnvelope = {
    schemaVersion: '1.0', kind: 'bads.report',
    projectId: (flags['project-id'] as string | undefined) ?? report.project.name,
    runId: (flags['run-id'] as string | undefined) ?? null,
    targetCommit: commit, dirty: commit === null ? null : !g.ok,
    producer: { toolId: 'universal-monetization', version: TOOL_VERSION, commit: null },
    mode: r.sections.some((s) => s.mode === 'actual') ? 'actual' : 'not-run',
    status: r.status,
    sections: r.sections.map(({ id, status, mode }) => ({ id, status, mode })),
    platforms: r.platforms,
    evidence: r.inputs,
    limitations: [
      ...limitations,
      ...(commit === null ? ['Not a git repository: targetCommit is unknown.'] : !g.ok ? ['The working tree has uncommitted changes: the evidence may not match targetCommit.'] : []),
      'producer.commit is null: an installed bum does not know its own git commit; pin by version and package digest.',
    ],
    generatedAt: report.generatedAt,
  };
  const md = reportMarkdown(report, 'Monetization evidence');
  const saved = flags.save ? saveReport(root, flags.out, 'monetization-evidence', report, md) : [];
  if (flags.save) {
    const dir = isAbsolute(flags.out) ? flags.out : join(root, flags.out);
    writeText(join(dir, 'monetization-evidence.bads.json'), JSON.stringify(envelope, null, 2) + '\n');
    saved.push(join(dir, 'monetization-evidence.bads.json'));
  }
  const text = [`Evidence: ${r.status.toUpperCase()}`, ...r.sections.map((s) => `  ${s.id.padEnd(12)} ${s.status.padEnd(8)} (${s.mode})`)].join('\n');
  emit(io, flags, report, text, md);
  savedNote(io, flags, saved, root);
  if (r.status === 'fail') return EXIT.VIOLATION;
  if (r.status !== 'pass') return EXIT.MISSING_EVIDENCE;
  return EXIT.OK;
}

async function cmdRevenueExport(argv: string[], io: Io): Promise<number> {
  const { flags } = parse(argv, { events: { type: 'string' } }, io.cwd);
  if (flags.help) {
    io.out([
      'bum revenue-export --events events.json|events.jsonl [--format text|json|md] [--out reports] [--no-save]',
      'Reads RevenueCat webhook events (bodies, stored records or bare events; JSON array or JSON Lines), e.g. what',
      '@brilliance/monetization-ssv handleRevenueCatWebhook stored. No API is called. SANDBOX events are never revenue.',
      'Figures are labelled actual (store price as reported), estimate (USD conversion, store fee) or unknown (null, never 0).',
    ].join('\n'));
    return EXIT.OK;
  }
  const root = rootOf(flags, io);
  const rel = flags['events'] as string | undefined;
  if (!rel) throw new UsageError('--events <file> is required');
  let text: string;
  try { text = readFileSync(isAbsolute(rel) ? rel : join(root, rel), 'utf8'); } catch { io.err(`--events: cannot read ${rel}`); return EXIT.MISSING_EVIDENCE; }
  let input: unknown = text;
  if (/^\s*\[/.test(text)) {
    try { input = JSON.parse(text); } catch { io.err('--events: invalid JSON'); return EXIT.MISSING_EVIDENCE; }
  }
  const parsed = parseRevenueCatEvents(input);
  if (!parsed.ok) { io.err(`--events: ${parsed.reason}`); return EXIT.MISSING_EVIDENCE; }
  const s = summarizeTransactions(parsed.value);
  const noRevenue = s.byCurrency.length === 0;
  const limitations = [
    'Reads a local export of RevenueCat webhook events; no RevenueCat, App Store or Google Play API was called.',
    '"actual" is the price the store charged as RevenueCat reported it, which may include sales tax/VAT. USD conversion and store fees (take-home share) are estimates; the store payout is unknown.',
    'SANDBOX (test) purchases are excluded from every figure. Simulated revenue (bum simulate) is never part of this export.',
    'Only events present in the file are counted: missed webhook deliveries make the totals low.',
    ...(parsed.value.invalid ? [`${parsed.value.invalid} item(s) were not RevenueCat events and were skipped.`] : []),
  ];
  const report = makeReport(io, root, 'monetization-revenue-export', {
    status: noRevenue ? 'unknown' : 'pass',
    summary: {
      productionEvents: s.production, sandboxExcluded: s.sandboxExcluded, nonRevenueEvents: s.nonRevenueEvents,
      duplicateEvents: parsed.value.duplicateEvents, duplicateTransactions: parsed.value.duplicateTransactions, invalid: parsed.value.invalid,
      from: s.from, to: s.to, monthlyNetUsd: s.monthlyNetUsd.value, monthlyNetUsdBasis: s.monthlyNetUsd.basis,
    },
    data: { byCurrency: s.byCurrency, usd: s.usd, byCountry: s.byCountry, byMonth: s.byMonth, payout: s.payout },
    limitations,
  });
  const md = reportMarkdown(report, 'IAP revenue export');
  const saved = flags.save ? saveReport(root, flags.out, 'revenue-export', report, md) : [];
  const f = (x: { value: number | null; basis: string }) => (x.value === null ? 'unknown' : `${x.value} (${x.basis})`);
  const out = [
    `IAP revenue export: ${s.production} production event(s), ${s.sandboxExcluded} sandbox excluded, ${parsed.value.duplicateEvents + parsed.value.duplicateTransactions} duplicate(s) dropped`,
    ...s.byCurrency.map((c) => `  ${c.currency}: gross ${f(c.gross)}, refunded ${f(c.refunded)}, store fee ${f(c.storeFee)}, net ${f(c.net)}`),
    `  USD net ${f(s.usd.net)}; per month ${f(s.monthlyNetUsd)}; payout unknown`,
  ].join('\n');
  emit(io, flags, report, out, md);
  savedNote(io, flags, saved, root);
  if (noRevenue) { io.err('bum revenue-export: no production purchase or refund in the file (sandbox events are not revenue).'); return EXIT.MISSING_EVIDENCE; }
  return EXIT.OK;
}

async function cmdExperiment(argv: string[], io: Io): Promise<number> {
  const { flags } = parse(argv, {
    id: { type: 'string' }, hypothesis: { type: 'string' }, metric: { type: 'string' }, share: { type: 'string' }, days: { type: 'string' }, 'cost-cap': { type: 'string' },
    set: { type: 'string', multiple: true }, config: { type: 'string' }, readback: { type: 'string' }, proposal: { type: 'string' }, condition: { type: 'string' },
  }, io.cwd);
  if (flags.help) {
    io.out([
      'bum experiment --id fewer-interstitials --hypothesis "..." --metric "D7 retention" --set interstitial_max_per_day=2 [--set k=v …] [--share 10] [--days 14] [--cost-cap 0]',
      'bum experiment --readback remoteconfig.json --proposal reports/experiment-<id>.json --condition <condition name>',
      'Writes a proposal for the owner (requiresOwnerApproval, applied: false). Nothing is published or applied.',
      'Refused: unknown keys (prices/subscriptions are store settings), turning on a format the shipped config has off,',
      'turning off new-user protection, values below the safety floor, test groups over 50 %.',
    ].join('\n'));
    return EXIT.OK;
  }
  const root = rootOf(flags, io);
  if (flags['readback']) {
    const at = (rel: string) => (isAbsolute(rel) ? rel : join(root, rel));
    const tpl = readJsonFile(at(flags['readback'] as string));
    if (!tpl.ok) { io.err(`--readback: ${tpl.reason}`); return EXIT.MISSING_EVIDENCE; }
    const pr = flags['proposal'] ? readJsonFile(at(flags['proposal'] as string)) : null;
    if (!pr) throw new UsageError('--readback needs --proposal <experiment report>');
    if (!pr.ok) { io.err(`--proposal: ${pr.reason}`); return EXIT.MISSING_EVIDENCE; }
    const proposal = ((pr.value as { data?: { proposal?: ExperimentProposal } }).data?.proposal) ?? (pr.value as ExperimentProposal);
    if (!Array.isArray(proposal?.changes)) { io.err('--proposal: not an experiment proposal'); return EXIT.MISSING_EVIDENCE; }
    const condition = flags['condition'] as string | undefined;
    if (!condition) throw new UsageError('--readback needs --condition <the experiment condition name in Remote Config>');
    const r = readbackExperiment(proposal, tpl.value, condition);
    if ('error' in r) { io.err(`--readback: ${r.error}`); return EXIT.MISSING_EVIDENCE; }
    const ok = r.mismatches.length === 0;
    io.out(flags.format === 'json' ? JSON.stringify({ condition, ...r, status: ok ? 'pass' : 'fail' }) : [`Readback (${condition}): ${ok ? 'MATCHES' : 'DIFFERS'}`, ...r.mismatches.map((m) => `  ${m.key} (${m.scope === 'condition' ? 'test group' : 'everyone else'}): expected ${m.expected}, live ${m.live ?? 'missing'}`)].join('\n'));
    return ok ? EXIT.OK : EXIT.VIOLATION;
  }
  const loaded = loadConfig(root, flags);
  if (!loaded.result.ok) { io.err(`${loaded.path}: ${loaded.result.reason}`); return EXIT.MISSING_EVIDENCE; }
  const v = validateConfig(stripSchema(loaded.result.value));
  if (!v.ok || !v.config) { io.err(`${loaded.path}: invalid config (run bum validate)`); return EXIT.VIOLATION; }
  const set: Record<string, string> = {};
  for (const kv of (flags['set'] as string[] | undefined) ?? []) {
    const i = kv.indexOf('=');
    if (i <= 0) throw new UsageError(`--set ${kv}: use key=value`);
    set[kv.slice(0, i)] = kv.slice(i + 1);
  }
  const p = proposeExperiment(v.config, {
    id: (flags['id'] as string | undefined) ?? '', hypothesis: (flags['hypothesis'] as string | undefined) ?? '', primaryMetric: (flags['metric'] as string | undefined) ?? '',
    sharePercent: num(flags, 'share') ?? 10, durationDays: num(flags, 'days') ?? 14, costCap: num(flags, 'cost-cap') ?? 0, set,
  });
  if ('ok' in p) { io.err(`bum experiment: refused — ${p.reason}`); return EXIT.VIOLATION; }
  const report = makeReport(io, root, 'monetization-experiment', {
    status: 'pass',
    summary: { id: p.id, changes: p.changes.length, expandsAdLoad: p.publisherCheck.expandsAdLoad, requiresOwnerApproval: true, applied: false },
    data: { proposal: p },
    decision: { releaseBlocked: false, requiresReview: true },
    limitations: [
      'A proposal only: nothing was published to Remote Config and no user was assigned to a group.',
      'The owner approves, sets up the Remote Config condition for the test group, and runs a readback (bum experiment --readback) after publishing.',
      ...(p.publisherCheck.expandsAdLoad ? ['This experiment increases ad load for the test group: App Publisher policy check and explicit owner approval are required before it starts.'] : []),
      'Results must be read from measured data for the same period; bum does not judge an experiment from simulated figures.',
    ],
  });
  const md = reportMarkdown(report, `Experiment proposal ${p.id}`);
  const saved = flags.save ? saveReport(root, flags.out, `experiment-${p.id}`, report, md) : [];
  emit(io, flags, report, [`Experiment ${p.id}: proposal (not applied, owner approval required)`, ...p.changes.map((c) => `  ${c.key}: ${c.from} → ${c.to} (${c.direction})`), `  ${p.sharePercent}% of users, ${p.durationDays} days, cost cap ${p.costCap}`].join('\n'), md);
  savedNote(io, flags, saved, root);
  return EXIT.OK;
}

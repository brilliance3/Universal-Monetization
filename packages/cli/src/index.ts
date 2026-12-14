import { isAbsolute, join, resolve } from 'node:path';
import { PRESET_IDS, getPreset, resolveConfig, validateConfig, type PresetId } from '@brilliance/monetization-config-schema';
import { computeCostRecovery, parseCostOptimizerReport, recommendPolicy, type RecommendationInput } from '@brilliance/monetization-revenue-engine';
import { UsageError, parse, type Flags } from './args.js';
import { EXIT, TOOL_VERSION, defaultIo, exists, readJsonFile, writeText, type Io } from './io.js';
import { makeReport, reportMarkdown, saveReport, statusFromFindings, type Finding, type Report } from './report.js';
import { audit, stripSchema } from './commands/audit.js';
import { detect, detectText } from './commands/detect.js';
import { gitClean, planIntegrationChanges } from './commands/integrate.js';
import { planMigration } from './commands/migrate.js';
import { DEVICE_CHECKLIST, EVIDENCE_FILE, evaluateChecklist, readEvidence, writeEvidence, type DevicePlatform } from './commands/device-test.js';
import { unifiedDiff } from './diff.js';
import { remoteConfigTemplate } from './commands/remote-config.js';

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
  migrate                Plan to route direct ad-SDK calls (UM001) through the SDK
  test                   Device verification checklist; record human-verified results
  remote-config          Firebase Remote Config template from monetization.config.json
  disable                Turn ads off in monetization.config.json (dry run unless --apply)

Planned (not implemented yet — exit code 2):
  report, optimize, update

Common options:
  --root <dir>           Project root (default: cwd)
  --format text|json|md  Output format; json prints only JSON on stdout
  --out <dir>            Report directory (default: reports)
  --no-save              Do not write report files
  -h, --help             Show help

Exit codes: 0 ok · 1 policy violation · 2 usage/internal error · 3 missing evidence
`;

const PLANNED: Record<string, string> = {
  report: 'Phase 4 (revenue & cost reporting)',
  optimize: 'Phase 4/6 (policy optimisation)',
  update: 'Phase 5 (SDK and schema updates)',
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
  const commands: Record<string, Command> = { detect: cmdDetect, init: cmdInit, validate: cmdValidate, audit: cmdAudit, doctor: cmdDoctor, simulate: cmdSimulate, integrate: cmdIntegrate, migrate: cmdMigrate, test: cmdTest, 'remote-config': cmdRemoteConfig, disable: cmdDisable };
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
  let cost = num(flags, 'cost');
  let costBasis = 'assumed';
  let currency = (flags['currency'] as string | undefined) ?? 'KRW';
  if (cost === undefined) {
    const reportPath = (flags['cost-report'] as string | undefined) ?? '.cost/reports/latest.json';
    const file = readJsonFile(isAbsolute(reportPath) ? reportPath : join(root, reportPath));
    if (file.ok) {
      const parsed = parseCostOptimizerReport(file.value);
      if (!parsed.ok) { io.err(`${reportPath}: ${parsed.reason}`); return EXIT.MISSING_EVIDENCE; }
      cost = parsed.value.monthlyCost;
      costBasis = parsed.value.basis;
      if (!flags['currency']) currency = parsed.value.currency;
      limitations.push(`Cost from ${reportPath} (brilliance-cost-optimizer ${parsed.value.sourceVersion}, basis: ${parsed.value.basis}).`);
    }
  }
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
  if (flags.help) { io.out('bum migrate [--format text|json|md] [--no-save]   Read-only plan for direct ad-SDK calls (UM001).'); return EXIT.OK; }
  if (flags['apply']) { io.err('bum migrate --apply: not implemented yet — automatic rewriting is planned; apply the plan by hand (or with the Claude Code skill).'); return EXIT.ERROR; }
  const root = rootOf(flags, io);
  const { sites, filesScanned } = planMigration(root);
  const report = makeReport(io, root, 'monetization-migration-plan', {
    status: sites.length ? 'warning' : 'pass',
    summary: { sites: sites.length, files: new Set(sites.map((s) => s.file)).size, filesScanned },
    data: { sites },
    limitations: ['Read-only: no file is modified.', 'Pattern-based detection (same rules as bum audit UM001); calls built dynamically are not found.'],
  });
  const body = sites.length
    ? sites.map((s, i) => `${i + 1}. \`${s.file}${s.line ? `:${s.line}` : ''}\` (${s.kind})\n   - now: \`${s.code}\`\n   - use: ${s.replacement}`).join('\n')
    : 'No direct ad-SDK use found outside the adapter layer.';
  const md = reportMarkdown(report, 'Migration plan (dry run)', `## Sites\n\n${body}\n\nAfter migrating, run \`bum audit\` — UM001 must be gone.\n`);
  const saved = flags.save ? saveReport(root, flags.out, 'migration-plan', report, md) : [];
  emit(io, flags, report, `Migration plan: ${sites.length} site(s) in ${report.summary['files']} file(s)\n\n${body}`, md);
  savedNote(io, flags, saved, root);
  return EXIT.OK;
}

async function cmdTest(argv: string[], io: Io): Promise<number> {
  const { flags } = parse(argv, {
    platform: { type: 'string' }, record: { type: 'string' }, result: { type: 'string' }, by: { type: 'string' }, device: { type: 'string' }, notes: { type: 'string' }, list: { type: 'boolean' },
  }, io.cwd);
  if (flags.help) {
    io.out([
      'bum test [--platform android|ios] [--format text|json|md] [--no-save]   Evaluate the device checklist',
      'bum test --list                                                     Show the checks and how to run them',
      `bum test --record DEV-001 --platform android --result pass|fail --by <initials> [--device "Pixel 8, Android 16"] [--notes ...]`,
      `Evidence is stored in ${EVIDENCE_FILE}. Unverified checks exit 3 (missing evidence).`,
    ].join('\n'));
    return EXIT.OK;
  }
  const root = rootOf(flags, io);
  const platformFlag = flags['platform'] as string | undefined;
  if (platformFlag !== undefined && platformFlag !== 'android' && platformFlag !== 'ios') throw new UsageError('--platform must be android or ios');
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
  const platforms: DevicePlatform[] = platformFlag ? [platformFlag] : (['android', 'ios'] as const).filter((p) => d.platforms[p]);
  if (platforms.length === 0) { io.err('bum test: no android/ or ios/ project found — pass --platform to evaluate the checklist anyway.'); return EXIT.MISSING_EVIDENCE; }
  const items = evaluateChecklist(platforms, ev.value.entries);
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

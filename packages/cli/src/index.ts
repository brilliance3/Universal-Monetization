import { isAbsolute, join, resolve } from 'node:path';
import { PRESET_IDS, getPreset, resolveConfig, validateConfig, type PresetId } from '@brilliance/monetization-config-schema';
import { computeCostRecovery, parseCostOptimizerReport, recommendPolicy, type RecommendationInput } from '@brilliance/monetization-revenue-engine';
import { UsageError, parse, type Flags } from './args.js';
import { EXIT, TOOL_VERSION, defaultIo, exists, readJsonFile, writeText, type Io } from './io.js';
import { makeReport, reportMarkdown, saveReport, statusFromFindings, type Finding, type Report } from './report.js';
import { audit, stripSchema } from './commands/audit.js';
import { detect, detectText } from './commands/detect.js';

export { audit, detect, makeReport, type Report, type Finding, type Io };
export { EXIT } from './io.js';

const HELP = `bum ${TOOL_VERSION} — Brilliance Universal Monetization CLI

Usage: bum <command> [options]

Implemented (Phase 1):
  detect                 Detect platform, frameworks, Firebase, ad/IAP/consent SDKs
  init                   Create monetization.config.json from a preset
  validate               Validate monetization.config.json (schema + safety limits)
  audit                  Policy & security audit → reports/monetization-audit.{json,md}
  doctor                 Diagnose SDK setup and environment
  simulate               Cost-recovery simulation → reports/revenue-simulation.json
  integrate              Print an integration plan (dry run only in Phase 1)
  disable                Turn ads off in monetization.config.json (dry run unless --apply)

Planned (not implemented yet — exit code 2):
  report, optimize, test, migrate, update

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
  test: 'Phase 2 (device / provider integration tests)',
  migrate: 'Phase 2 (migration from direct AdMob integrations)',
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
  const commands: Record<string, Command> = { detect: cmdDetect, init: cmdInit, validate: cmdValidate, audit: cmdAudit, doctor: cmdDoctor, simulate: cmdSimulate, integrate: cmdIntegrate, disable: cmdDisable };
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
  if (flags.help) { io.out('bum integrate [--preset id] [--dry-run]   (--apply is not available in Phase 1)'); return EXIT.OK; }
  if (flags['apply']) {
    io.err('bum integrate --apply is not implemented in Phase 1. Use the generated plan (reports/integration-plan.md) and apply it manually or with the Claude Code skill.');
    return EXIT.ERROR;
  }
  const root = rootOf(flags, io);
  const d = detect(root);
  const preset = ((flags['preset'] as string | undefined) ?? d.suggestedPreset) as PresetId;
  if (!(PRESET_IDS as readonly string[]).includes(preset)) throw new UsageError(`unknown preset "${preset}"`);
  const a = audit({ root });
  const bypasses = a.findings.filter((f) => f.id === 'UM001');
  const pm = d.packageManager === 'pnpm' ? 'pnpm add' : d.packageManager === 'yarn' ? 'yarn add' : 'npm install';
  const react = d.frameworks.includes('react');
  const steps: { title: string; files: string[]; detail: string }[] = [];
  steps.push({ title: 'Install the SDK', files: ['package.json'], detail: `${pm} @brilliance/monetization${react ? ' @brilliance/monetization-react' : ''}` });
  if (!d.monetizationConfig) steps.push({ title: 'Create the policy config', files: ['monetization.config.json'], detail: `bum init --preset ${preset}  (then confirm privacy.audience)` });
  steps.push({ title: 'Create the monetization instance', files: ['src/monetization.ts (new)'], detail: `createMonetization({ appId, preset: '${preset}', provider: createMockProvider(), testMode: true }) — real providers arrive in Phase 2.` });
  if (react) steps.push({ title: 'Wrap the app root', files: ['src/main.tsx (or App root)'], detail: '<MonetizationProvider monetization={monetization}>…</MonetizationProvider>' });
  steps.push({ title: 'Report app state', files: ['game/screen state transitions'], detail: "Call setContext('gameplay' | 'game_completed' | 'home' | …) on every state change (or useAppContext in React). Unknown state blocks forced ads." });
  steps.push({ title: 'Record completed sessions', files: ['game-over / task-complete handler'], detail: 'monetization.recordSessionCompleted()' });
  steps.push({ title: 'Add an opt-in rewarded entry point', files: ['result / home screen'], detail: "Show the button only when useRewardedAd(...).available (or check('rewarded').allowed); grant in onReward." });
  steps.push({ title: 'Pause/restore game state around ads', files: ['audio/input/timer managers'], detail: 'Use onAdStart / onAdEnd callbacks to mute audio, pause timers and restore orientation/input.' });
  if (bypasses.length) steps.push({ title: 'Route existing ad calls through the SDK', files: [...new Set(bypasses.map((b) => b.file ?? '?'))], detail: 'These files call an ad SDK directly (UM001) and bypass the Policy Engine.' });
  steps.push({ title: 'Verify', files: [], detail: 'bum validate && bum audit' });
  const untouched = ['game logic', 'UI design system', 'authentication', 'Firebase Security Rules'];
  const md = [
    '# Integration plan (dry run)',
    '',
    `Preset: **${preset}** · Stack: ${d.frameworks.join(', ') || 'unknown'} · Package manager: ${d.packageManager ?? 'unknown'}`,
    '',
    'No files were changed. `--apply` is not available in Phase 1.',
    '',
    ...steps.map((s, i) => `${i + 1}. **${s.title}**${s.files.length ? ` — ${s.files.map((f) => `\`${f}\``).join(', ')}` : ''}\n   - ${s.detail}`),
    '',
    `Out of scope (never modified): ${untouched.join(', ')}.`,
    '',
  ].join('\n');
  const report = makeReport(io, root, 'monetization-integration-plan', {
    status: 'not-run',
    summary: { preset, steps: steps.length, directSdkCalls: bypasses.length, applied: false },
    data: { steps, detection: d },
    limitations: ['Dry run only. Automatic application (--apply) is planned for a later phase.'],
  });
  const saved = flags.save ? [...saveReport(root, flags.out, 'integration-plan', report), (() => { const p = join(isAbsolute(flags.out) ? flags.out : join(root, flags.out), 'integration-plan.md'); writeText(p, md); return p; })()] : [];
  emit(io, flags, report, md, md);
  savedNote(io, flags, saved, root);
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

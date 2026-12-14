// Builds reports/test-report.json from real tool output (no hand-entered numbers).
// Inputs: test-results/vitest-results.json, coverage/coverage-summary.json, test-results/e2e-results.json
// Usage: pnpm report:tests   (runs vitest with coverage + json first; run `pnpm test:e2e` before for e2e data)
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { relative } from 'node:path';

const root = process.cwd();
const read = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null);
const rel = (p) => relative(root, p).split('\\').join('/');
const sh = (c) => { try { return execSync(c, { encoding: 'utf8' }).trim(); } catch { return null; } };

const vitest = read('test-results/vitest-results.json');
const cov = read('coverage/coverage-summary.json');
const e2e = read('test-results/e2e-results.json');
if (!vitest || !cov) { console.error('missing vitest or coverage output'); process.exit(3); }

const suites = {};
for (const f of vitest.testResults) {
  const file = rel(f.name);
  const kind = file.split('/')[1];
  const s = (suites[kind] ??= { files: 0, tests: 0, passed: 0, failed: 0, skipped: 0, fileResults: [] });
  const n = f.assertionResults.length;
  const passed = f.assertionResults.filter((a) => a.status === 'passed').length;
  const failed = f.assertionResults.filter((a) => a.status === 'failed').length;
  s.files += 1; s.tests += n; s.passed += passed; s.failed += failed; s.skipped += n - passed - failed;
  s.fileResults.push({ file, tests: n, passed, failed });
}

const pct = (m) => ({ statements: m.statements.pct, branches: m.branches.pct, functions: m.functions.pct, lines: m.lines.pct });
const byPackage = {};
for (const [k, v] of Object.entries(cov)) {
  if (k === 'total') continue;
  const pkg = rel(k).split('/')[1];
  const agg = (byPackage[pkg] ??= { statements: [0, 0], branches: [0, 0], functions: [0, 0], lines: [0, 0] });
  for (const m of ['statements', 'branches', 'functions', 'lines']) { agg[m][0] += v[m].covered; agg[m][1] += v[m].total; }
}
const packageCoverage = Object.fromEntries(Object.entries(byPackage).sort().map(([p, a]) => [p, Object.fromEntries(Object.entries(a).map(([m, [c, t]]) => [m, t ? Math.round((c / t) * 10000) / 100 : 100]))]));

let e2eSummary = { status: 'not-run' };
if (e2e) {
  const specs = [];
  const walk = (suite, title) => {
    for (const s of suite.specs ?? []) for (const t of s.tests) specs.push({ title: [title, s.title].filter(Boolean).join(' › '), project: t.projectName, status: t.results.at(-1)?.status ?? 'unknown' });
    for (const c of suite.suites ?? []) walk(c, suite.title && !suite.title.endsWith('.ts') ? suite.title : '');
  };
  for (const s of e2e.suites) walk(s, '');
  e2eSummary = {
    status: e2e.stats.unexpected === 0 ? 'pass' : 'fail',
    tool: 'playwright',
    projects: [...new Set(specs.map((s) => s.project))],
    tests: specs.length,
    passed: specs.filter((s) => s.status === 'passed').length,
    failed: e2e.stats.unexpected,
    flaky: e2e.stats.flaky,
    startedAt: e2e.stats.startTime,
    durationMs: Math.round(e2e.stats.duration),
    results: specs,
  };
}

const thresholds = (() => {
  const src = readFileSync('vitest.config.ts', 'utf8');
  return [...src.matchAll(/'(packages\/[^']+)':\s*\{([^}]*)\}/g)].map(([, glob, body]) => ({ glob, ...Object.fromEntries([...body.matchAll(/(\w+):\s*(\d+)/g)].map(([, k, v]) => [k, Number(v)])) }));
})();

const thresholdsMet = thresholds.every((t) => {
  const c = packageCoverage[t.glob.split('/')[1]];
  return c && ['statements', 'branches', 'functions', 'lines'].every((m) => t[m] === undefined || c[m] >= t[m]);
});
const unitLike = vitest.numFailedTests === 0 && vitest.success !== false;
const report = {
  schemaVersion: '1.0.0',
  reportType: 'test-report',
  tool: { name: 'brilliance-universal-monetization', version: JSON.parse(readFileSync('packages/cli/package.json', 'utf8')).version },
  generatedAt: new Date().toISOString(),
  // The report is usually committed together with the code it describes, so it records the parent commit
  // and whether the tree had uncommitted changes when the tests ran.
  project: { root: '.', baseCommit: sh('git rev-parse --short HEAD'), workingTreeDirty: (sh('git status --porcelain') ?? '') !== '' },
  status: unitLike && thresholdsMet && e2eSummary.status !== 'fail' ? 'pass' : 'fail',
  environment: { node: process.version, platform: process.platform },
  summary: {
    vitest: { files: vitest.testResults.length, tests: vitest.numTotalTests, passed: vitest.numPassedTests, failed: vitest.numFailedTests, skipped: vitest.numPendingTests + vitest.numTodoTests },
    e2e: e2eSummary.status === 'not-run' ? { status: 'not-run' } : { tests: e2eSummary.tests, passed: e2eSummary.passed, failed: e2eSummary.failed },
    coverage: pct(cov.total),
  },
  suites,
  coverage: { total: pct(cov.total), byPackage: packageCoverage, thresholds, thresholdsMet },
  e2e: e2eSummary,
  notVerified: [
    'Real ad providers (AdMob, AdSense): no adapter exists; all ad tests use the deterministic Mock Provider and make no network requests.',
    'Google UMP / Apple ATT consent flows: not implemented; consent is injected via setConsent() in tests.',
    'Native devices (Android/iOS), Capacitor, React Native, Flutter, Unity: not built or run.',
    'In-app purchases and receipt verification: not implemented.',
    'Firebase Remote Config / Analytics / Cloud Functions: not implemented; RemoteConfigSource is tested with in-memory fakes.',
    'GitHub Actions workflows: written but not yet executed on GitHub.',
  ],
};
mkdirSync('reports', { recursive: true });
writeFileSync('reports/test-report.json', JSON.stringify(report, null, 2) + '\n');
console.log(`reports/test-report.json: vitest ${report.summary.vitest.passed}/${report.summary.vitest.tests}, e2e ${e2eSummary.passed ?? '-'}/${e2eSummary.tests ?? '-'}, coverage lines ${report.coverage.total.lines}%`);

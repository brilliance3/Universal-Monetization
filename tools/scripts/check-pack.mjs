#!/usr/bin/env node
// Release gate: pack every publishable package exactly as `changeset publish` would
// (`pnpm pack`, which rewrites workspace: ranges) and check the tarball:
//   - every entry point in main/module/types/exports/bin exists in the tarball
//   - no sources, tests, maps of secrets or local config files are shipped
//   - no `workspace:` range survives; internal deps point at the same release set
//   - license, repository and README are present
// Needs built dist/ (`pnpm build`). Writes only to a temp directory. Exit 1 on any problem.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'um-pack-'));
const problems = [];
const FORBIDDEN = [/^src\//, /\.test\./, /^tests?\//, /(^|\/)\.env/, /tsconfig/, /tsup\.config/, /\.tsbuildinfo$/, /(^|\/)node_modules\//];

function entryPoints(pkg) {
  const out = new Set();
  const add = (v) => { if (typeof v === 'string') out.add(v.replace(/^\.\//, '')); else if (v && typeof v === 'object') Object.values(v).forEach(add); };
  add(pkg.main); add(pkg.module); add(pkg.types); add(pkg.exports); add(pkg.bin);
  return [...out];
}

const versions = {};
const dirs = readdirSync(join(root, 'packages')).filter((d) => existsSync(join(root, 'packages', d, 'package.json'))).sort();
for (const d of dirs) {
  const pkg = JSON.parse(readFileSync(join(root, 'packages', d, 'package.json'), 'utf8'));
  if (!pkg.private) versions[pkg.name] = pkg.version;
}

let checked = 0;
for (const d of dirs) {
  const dir = join(root, 'packages', d);
  const src = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  if (src.private) continue;
  const dest = join(work, d);
  execFileSync('pnpm', ['pack', '--pack-destination', dest], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  const tgz = readdirSync(dest).find((f) => f.endsWith('.tgz'));
  execFileSync('tar', ['-xzf', join(dest, tgz), '-C', dest]);
  const files = execFileSync('tar', ['-tzf', join(dest, tgz)]).toString().trim().split('\n').map((f) => f.replace(/^package\//, ''));
  const packed = JSON.parse(readFileSync(join(dest, 'package', 'package.json'), 'utf8'));
  const p = (m) => problems.push(`${src.name}: ${m}`);

  for (const e of entryPoints(packed)) if (!files.includes(e)) p(`entry point ${e} is not in the tarball (run pnpm build?)`);
  for (const f of files) if (FORBIDDEN.some((re) => re.test(f))) p(`ships ${f}`);
  if (!files.includes('README.md')) p('README.md missing');
  if (!packed.license) p('license missing');
  if (!packed.repository?.directory) p('repository.directory missing');
  for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
    for (const [name, range] of Object.entries(packed[field] ?? {})) {
      if (String(range).startsWith('workspace:')) p(`${field}.${name} still "${range}"`);
      if (name in versions && !String(range).includes(versions[name])) p(`${field}.${name} = "${range}" does not match release version ${versions[name]}`);
    }
  }
  checked++;
}
rmSync(work, { recursive: true, force: true });
if (problems.length) { for (const m of problems) console.error(`✖ ${m}`); process.exit(1); }
console.log(`✔ ${checked} packages pack cleanly (entry points present, no sources, no workspace: ranges)`);

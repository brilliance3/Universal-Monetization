#!/usr/bin/env node
// Architecture guard: workspace package graph must be acyclic, and each package may only
// depend on the packages its layer allows (spec §4: independent responsibilities, no cycles).
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const pkgsDir = join(root, 'packages');
const pkgs = new Map();
for (const dir of readdirSync(pkgsDir)) {
  const f = join(pkgsDir, dir, 'package.json');
  if (!existsSync(f)) continue;
  const p = JSON.parse(readFileSync(f, 'utf8'));
  const deps = Object.keys({ ...p.dependencies, ...p.peerDependencies }).filter((d) => d.startsWith('@brilliance/'));
  pkgs.set(p.name, { dir, deps, external: Object.keys(p.dependencies ?? {}).filter((d) => !d.startsWith('@brilliance/')) });
}

const ALLOWED = {
  'config-schema': [],
  'context-engine': ['config-schema'],
  'frequency-controller': ['config-schema'],
  'policy-engine': ['config-schema', 'context-engine'],
  'reward-engine': ['config-schema'],
  'usage-engine': ['config-schema'],
  'revenue-engine': [],
  'house-ads': ['config-schema'],
  'adapter-storage': ['config-schema'],
  'adapter-mock': ['config-schema'],
  'adapter-admob': ['config-schema'],
  'adapter-firebase': ['config-schema'],
  'adapter-adsense': ['config-schema'],
  'adapter-gpt': ['config-schema'],
  'adapter-tcf': ['config-schema'],
  'adapter-revenuecat': ['config-schema'],
  ssv: [],
  core: ['config-schema', 'context-engine', 'frequency-controller', 'policy-engine', 'reward-engine', 'usage-engine', 'house-ads', 'adapter-storage', 'adapter-mock'],
  react: ['core'],
  cli: ['config-schema', 'revenue-engine'],
};
const nameToDir = new Map([...pkgs].map(([n, v]) => [n, v.dir]));
const errors = [];

for (const [name, { dir, deps, external }] of pkgs) {
  const allowed = ALLOWED[dir];
  if (!allowed) { errors.push(`${name}: not registered in tools/audit/check-deps.mjs`); continue; }
  for (const d of deps) {
    if (!allowed.includes(nameToDir.get(d))) errors.push(`${name} → ${d} is not an allowed dependency`);
  }
  // Runtime engines ship with zero third-party dependencies.
  if (dir !== 'react' && external.length) errors.push(`${name} has third-party runtime dependencies: ${external.join(', ')}`);
}

// Cycle detection
const state = new Map();
const visit = (n, path) => {
  if (state.get(n) === 'done') return;
  if (state.get(n) === 'active') { errors.push(`cycle: ${[...path, n].join(' → ')}`); return; }
  state.set(n, 'active');
  for (const d of pkgs.get(n)?.deps ?? []) visit(d, [...path, n]);
  state.set(n, 'done');
};
for (const n of pkgs.keys()) visit(n, []);

if (errors.length) { console.error(errors.map((e) => `✖ ${e}`).join('\n')); process.exit(1); }
console.log(`✔ ${pkgs.size} packages, dependency graph acyclic and within layer rules`);

#!/usr/bin/env node
// Release preflight against the npm registry. Read-only and anonymous: it never logs in,
// never reads NPM_TOKEN and never publishes. For every publishable package it checks
//   - whether the name exists on the registry, and
//   - that the version about to be published is not already there,
// and it reports the changesets `access` setting. Scope ownership (who may publish under
// @brilliance) cannot be seen anonymously: check it with `npm access list packages` or
// `npm org ls` using your own login.
//
// Usage: node tools/scripts/check-registry.mjs [--json] [--registry https://registry.npmjs.org]
// Exit codes: 0 ready, 1 a version is already published (or a package is malformed),
//             3 the registry could not be reached (nothing verified).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function publishablePackages(root) {
  const dir = join(root, 'packages');
  return readdirSync(dir)
    .filter((d) => existsSync(join(dir, d, 'package.json')))
    .sort()
    .map((d) => JSON.parse(readFileSync(join(dir, d, 'package.json'), 'utf8')))
    .filter((p) => !p.private)
    .map((p) => ({ name: p.name, version: p.version }));
}

/**
 * @param {{ packages: {name: string, version: string}[], access: string, registry?: string,
 *           fetch?: typeof fetch, timeoutMs?: number }} o
 */
export async function preflight(o) {
  const registry = (o.registry ?? 'https://registry.npmjs.org').replace(/\/$/, '');
  const doFetch = o.fetch ?? fetch;
  const results = [];
  for (const p of o.packages) {
    const url = `${registry}/${p.name.replace(/\//g, '%2f')}`;
    try {
      const res = await doFetch(url, { headers: { accept: 'application/vnd.npm.install-v1+json' }, signal: AbortSignal.timeout(o.timeoutMs ?? 10_000) });
      if (res.status === 404) { results.push({ ...p, state: 'new' }); continue; }
      if (!res.ok) { results.push({ ...p, state: 'unreachable', detail: `HTTP ${res.status}` }); continue; }
      const doc = await res.json();
      const published = Object.keys(doc.versions ?? {});
      results.push({ ...p, state: published.includes(p.version) ? 'already_published' : 'update', latest: doc['dist-tags']?.latest ?? null });
    } catch (e) {
      results.push({ ...p, state: 'unreachable', detail: e instanceof Error ? e.message : String(e) });
    }
  }
  const notes = [];
  if (o.access === 'restricted') notes.push('changesets access is "restricted": scoped packages publish as private packages (needs a paid npm org). Set "access": "public" in .changeset/config.json for an open-source release.');
  if (results.some((r) => r.state === 'new')) notes.push('New package names: publishing needs an npm account that owns the scope (user or org). Check with your own login: npm access list packages <scope>.');
  const status = results.some((r) => r.state === 'already_published') ? 'fail' : results.some((r) => r.state === 'unreachable') ? 'unverified' : 'pass';
  return { status, registry, access: o.access, results, notes };
}

async function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const args = process.argv.slice(2);
  const ri = args.indexOf('--registry');
  const access = JSON.parse(readFileSync(join(root, '.changeset', 'config.json'), 'utf8')).access ?? 'restricted';
  const report = await preflight({ packages: publishablePackages(root), access, ...(ri >= 0 ? { registry: args[ri + 1] } : {}) });
  if (args.includes('--json')) console.log(JSON.stringify(report, null, 2));
  else {
    const mark = { new: '+ new', update: '↑ update', already_published: '✖ already published', unreachable: '? unreachable' };
    for (const r of report.results) console.log(`${mark[r.state]}  ${r.name}@${r.version}${r.latest ? ` (latest ${r.latest})` : ''}${r.detail ? ` — ${r.detail}` : ''}`);
    for (const n of report.notes) console.log(`note: ${n}`);
    console.log(report.status === 'pass' ? '✔ no version is already on the registry' : report.status === 'fail' ? '✖ bump the versions above before publishing' : '? registry not reachable: nothing verified');
  }
  process.exit(report.status === 'pass' ? 0 : report.status === 'fail' ? 1 : 3);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();

import { join } from 'node:path';
import { REMOTE_KEYS, migrateConfig, type ConfigMigrationResult } from '@brilliance/monetization-config-schema';
import { readJsonFile } from '../io.js';
import { PACKAGE_VERSIONS } from '../version.generated.js';
import type { Finding } from '../report.js';

export type PackageState = 'current' | 'older' | 'newer' | 'unknown';

export interface PackageCheck {
  name: string;
  /** Range declared in package.json. */
  declared: string;
  /** Version found in node_modules, when installed. */
  installed: string | null;
  /** Version of the same package in this CLI's release set. */
  available: string;
  state: PackageState;
}

export interface UpdateCheck {
  packages: PackageCheck[];
  config: (ConfigMigrationResult & { path: string }) | null;
  remoteTemplate: { path: string; missingKeys: string[]; unknownKeys: string[] } | null;
  findings: Finding[];
}

function semver(v: string | null): [number, number, number] | null {
  const m = v ? /(\d+)\.(\d+)\.(\d+)/.exec(v) : null;
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function cmp(a: [number, number, number], b: [number, number, number]): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/**
 * Compare the project with this CLI's release set. Local only: the npm registry is not
 * queried, so "available" means "what this CLI ships with", not "latest published".
 */
export function checkForUpdates(root: string, configPath: string, templatePath: string): UpdateCheck {
  const findings: Finding[] = [];
  const packages: PackageCheck[] = [];
  const pkg = readJsonFile(join(root, 'package.json'));
  if (pkg.ok) {
    const p = pkg.value as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    const deps = { ...p.devDependencies, ...p.dependencies };
    for (const [name, declared] of Object.entries(deps).sort(([a], [b]) => a.localeCompare(b))) {
      const available = PACKAGE_VERSIONS[name];
      if (!available) continue;
      const inst = readJsonFile(join(root, 'node_modules', ...name.split('/'), 'package.json'));
      const installed = inst.ok && typeof (inst.value as { version?: unknown }).version === 'string' ? (inst.value as { version: string }).version : null;
      const have = semver(installed) ?? (declared.startsWith('workspace:') ? null : semver(declared));
      const state: PackageState = have === null ? 'unknown' : cmp(have, semver(available)!) < 0 ? 'older' : cmp(have, semver(available)!) > 0 ? 'newer' : 'current';
      packages.push({ name, declared, installed, available, state });
    }
    const older = packages.filter((x) => x.state === 'older');
    if (older.length) {
      findings.push({ id: 'UPD-001', severity: 'warning', title: 'SDK packages older than this CLI', message: older.map((x) => `${x.name} ${x.installed ?? x.declared} → ${x.available}`).join(', '), remediation: `Update together (linked release set): ${older.map((x) => `${x.name}@^${x.available}`).join(' ')}, then read CHANGELOG.md and run bum validate and bum audit.` });
    }
    if (packages.some((x) => x.state === 'newer')) {
      findings.push({ id: 'UPD-002', severity: 'warning', title: 'CLI older than the installed SDK', message: 'This CLI may not know newer config fields or rules.', remediation: 'Update @brilliance/monetization-cli to the same version as the SDK.' });
    }
    const versions = new Set(packages.map((x) => x.installed ?? semver(x.declared)?.join('.')).filter(Boolean));
    if (versions.size > 1) {
      findings.push({ id: 'UPD-003', severity: 'warning', title: 'Mixed SDK package versions', message: `Universal Monetization packages are released together; found ${[...versions].join(', ')}.`, remediation: 'Install the same version of every @brilliance/monetization* package.' });
    }
  }

  let config: UpdateCheck['config'] = null;
  const cfg = readJsonFile(join(root, configPath));
  if (cfg.ok) {
    const r = migrateConfig(cfg.value);
    config = { ...r, path: configPath };
    if (r.status === 'migrated') findings.push({ id: 'UPD-004', severity: 'warning', title: 'Config schema migration available', message: `${configPath}: ${r.notes.join('; ')}`, file: configPath, remediation: 'Run bum update --apply (rewrites only the config file).' });
    if (r.status === 'newer' || r.status === 'unsupported') findings.push({ id: 'UPD-005', severity: 'error', title: 'Config schema not supported by this CLI', message: `${configPath}: ${r.notes.join('; ')}`, file: configPath, remediation: r.status === 'newer' ? 'Update the SDK and CLI.' : 'Fix schemaVersion or recreate the file with bum init.' });
  } else if (cfg.reason !== 'not found') {
    findings.push({ id: 'UPD-005', severity: 'error', title: 'Config file unreadable', message: `${configPath}: ${cfg.reason}`, file: configPath });
  }

  let remoteTemplate: UpdateCheck['remoteTemplate'] = null;
  const tpl = readJsonFile(join(root, templatePath));
  if (tpl.ok) {
    const groups = (tpl.value as { parameterGroups?: Record<string, { parameters?: Record<string, unknown> }> }).parameterGroups ?? {};
    const present = new Set(Object.keys(groups['universal_monetization']?.parameters ?? {}));
    const known = new Set<string>(REMOTE_KEYS);
    remoteTemplate = { path: templatePath, missingKeys: REMOTE_KEYS.filter((k) => !present.has(k)), unknownKeys: [...present].filter((k) => !known.has(k)).sort() };
    if (remoteTemplate.missingKeys.length || remoteTemplate.unknownKeys.length) {
      findings.push({ id: 'UPD-006', severity: 'warning', title: 'Remote Config template out of date', message: `${templatePath}: missing ${remoteTemplate.missingKeys.join(', ') || 'none'}; unknown ${remoteTemplate.unknownKeys.join(', ') || 'none'}`, file: templatePath, remediation: 'Regenerate with bum remote-config and merge into the published template by hand.' });
    }
  }
  return { packages, config, remoteTemplate, findings };
}

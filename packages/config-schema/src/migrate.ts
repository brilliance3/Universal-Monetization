/**
 * Config file schema migration (Phase 5).
 *
 * Versioning contract for `monetization.config.json`:
 *  - minor / patch releases of the schema only ADD optional fields, so an older 1.x file is
 *    valid as it is and migrating it only records the new version;
 *  - a breaking change bumps the major version and must ship a step in `CONFIG_MIGRATIONS`;
 *  - a file from a newer schema is never rewritten: the SDK/CLI reading it is too old.
 */
import { SCHEMA_VERSION } from './types.js';

export interface ConfigMigrationStep {
  /** Major version the step upgrades from (the step produces `fromMajor + 1`). */
  fromMajor: number;
  description: string;
  migrate(doc: Record<string, unknown>): Record<string, unknown>;
}

/** No breaking change has shipped yet: schema 1.x is the first major. */
export const CONFIG_MIGRATIONS: readonly ConfigMigrationStep[] = [];

export type ConfigMigrationStatus = 'current' | 'migrated' | 'newer' | 'unsupported';

export interface ConfigMigrationResult {
  status: ConfigMigrationStatus;
  from: string | null;
  to: string;
  /** The migrated document (`current`/`migrated`), otherwise the input unchanged. */
  config: unknown;
  /** Human-readable steps applied (or the reason nothing could be done). */
  notes: string[];
}

function parse(v: string): [number, number, number] | null {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function compare(a: [number, number, number], b: [number, number, number]): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

export function migrateConfig(input: unknown, steps: readonly ConfigMigrationStep[] = CONFIG_MIGRATIONS, target: string = SCHEMA_VERSION): ConfigMigrationResult {
  const to = parse(target);
  if (!to) throw new RangeError(`invalid target schema version "${target}"`);
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { status: 'unsupported', from: null, to: target, config: input, notes: ['config must be a JSON object'] };
  }
  let doc = { ...(input as Record<string, unknown>) };
  const raw = doc['schemaVersion'];
  const notes: string[] = [];
  let from: [number, number, number];
  if (raw === undefined) {
    from = [to[0], 0, 0];
    notes.push(`schemaVersion was missing; treated as ${from.join('.')}`);
  } else {
    const parsed = typeof raw === 'string' ? parse(raw) : null;
    if (!parsed) return { status: 'unsupported', from: String(raw), to: target, config: input, notes: [`schemaVersion ${JSON.stringify(raw)} is not a semver string`] };
    from = parsed;
  }
  const fromStr = raw === undefined ? null : from.join('.');
  if (compare(from, to) > 0) {
    return { status: 'newer', from: fromStr, to: target, config: input, notes: [`written for schema ${from.join('.')}, newer than ${target}: update the SDK and CLI; the file was not changed`] };
  }
  for (let major = from[0]; major < to[0]; major++) {
    const step = steps.find((s) => s.fromMajor === major);
    if (!step) return { status: 'unsupported', from: fromStr, to: target, config: input, notes: [`no migration from schema ${major}.x to ${major + 1}.x`] };
    doc = step.migrate(doc);
    notes.push(step.description);
  }
  if (compare(from, to) === 0 && raw !== undefined) return { status: 'current', from: fromStr, to: target, config: input, notes };
  if (from[0] === to[0]) notes.push(`schema ${from.join('.')} → ${target}: additive changes only, no data change`);
  doc['schemaVersion'] = target;
  return { status: 'migrated', from: fromStr, to: target, config: doc, notes };
}

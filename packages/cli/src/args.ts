import { parseArgs } from 'node:util';

export interface CommonFlags {
  root: string;
  format: 'text' | 'json' | 'md';
  out: string;
  save: boolean;
  help: boolean;
}

export type Flags = CommonFlags & Record<string, string | string[] | boolean | undefined>;

export const COMMON_OPTIONS = {
  root: { type: 'string' },
  format: { type: 'string' },
  out: { type: 'string' },
  'no-save': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
} as const;

export class UsageError extends Error {}

export function parse(argv: string[], extra: Record<string, { type: 'string' | 'boolean'; multiple?: boolean }>, cwd: string): { flags: Flags; positionals: string[] } {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: { ...COMMON_OPTIONS, ...extra }, allowPositionals: true, strict: true });
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
  const v = parsed.values as Record<string, string | string[] | boolean | undefined>;
  const format = (v['format'] as string | undefined) ?? 'text';
  if (!['text', 'json', 'md'].includes(format)) throw new UsageError(`--format must be text, json or md (got "${format}")`);
  return {
    flags: {
      ...v,
      root: (v['root'] as string | undefined) ?? cwd,
      format: format as CommonFlags['format'],
      out: (v['out'] as string | undefined) ?? 'reports',
      save: v['no-save'] !== true,
      help: v['help'] === true,
    },
    positionals: parsed.positionals,
  };
}

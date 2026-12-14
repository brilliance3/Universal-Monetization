import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { execFileSync } from 'node:child_process';

export const TOOL_NAME = 'brilliance-universal-monetization';
export { TOOL_VERSION } from './version.generated.js';

/** Exit codes shared with the other BADS CLIs. */
export const EXIT = { OK: 0, VIOLATION: 1, ERROR: 2, MISSING_EVIDENCE: 3 } as const;

export interface Io {
  out(text: string): void;
  err(text: string): void;
  cwd: string;
  now(): Date;
}

export const defaultIo: Io = {
  out: (t) => process.stdout.write(t.endsWith('\n') ? t : `${t}\n`),
  err: (t) => process.stderr.write(t.endsWith('\n') ? t : `${t}\n`),
  cwd: process.cwd(),
  now: () => new Date(),
};

export function readText(path: string): string | null {
  try { return readFileSync(path, 'utf8'); } catch { return null; }
}

export function readJsonFile(path: string): { ok: true; value: unknown } | { ok: false; reason: string } {
  const raw = readText(path);
  if (raw === null) return { ok: false, reason: 'not found' };
  try { return { ok: true, value: JSON.parse(raw) as unknown }; } catch (e) { return { ok: false, reason: `invalid JSON: ${(e as Error).message}` }; }
}

export function writeText(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

export function exists(path: string): boolean {
  return existsSync(path);
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.expo', '.dart_tool', 'Pods', '.gradle', 'reports', '.turbo', '.vite', 'test-results', 'playwright-report', 'DerivedData', '.idea', '.vscode']);

/** Walk source files under root, skipping vendor/build output. Bounded for safety. */
export function walk(root: string, exts: ReadonlySet<string>, maxFiles = 20_000, maxBytes = 1_000_000): string[] {
  const out: string[] = [];
  const stack = [root];
  while (stack.length && out.length < maxFiles) {
    const dir = stack.pop()!;
    let entries: string[];
    try { entries = readdirSync(dir); } catch { continue; }
    for (const name of entries) {
      if (SKIP_DIRS.has(name)) continue;
      const p = join(dir, name);
      let st;
      try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) { if (!name.startsWith('.') || name === '.github') stack.push(p); continue; }
      const dot = name.lastIndexOf('.');
      const ext = dot >= 0 ? name.slice(dot) : name;
      if ((exts.has(ext) || exts.has(name)) && st.size <= maxBytes) out.push(p);
    }
  }
  return out.sort();
}

export function rel(root: string, p: string): string {
  return relative(root, p).split(sep).join('/');
}

export function gitCommit(root: string): string | null {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || null;
  } catch {
    return null;
  }
}

import { join } from 'node:path';
import { readText, writeText } from '../io.js';
import type { Finding } from '../report.js';
import { audit, DIRECT_SHOW_RE } from './audit.js';

export interface MigrationSite {
  file: string;
  line: number | null;
  /** The code on that line, trimmed. */
  code: string;
  kind: 'import' | 'show' | 'load' | 'other';
  replacement: string;
}

/** Direct ad-SDK calls and the SDK call that replaces each (policy-checked). */
const REPLACEMENTS: [RegExp, MigrationSite['kind'], string][] = [
  [/showRewardVideoAd|showRewardInterstitialAd|RewardedAd\.|GADRewardedAd/, 'show', "await monetization.showRewarded({ placement, reward: { type, amount }, onReward }) — grant the reward only in onReward"],
  [/showInterstitial|InterstitialAd\.|GADInterstitialAd/, 'show', "await monetization.showInterstitial({ placement }) — call it at a natural break; the policy may decline"],
  [/AppOpenAd\./, 'show', "await monetization.show('app_open', { placement })"],
  [/showBanner|BannerView|GADBannerView|AdView\b/, 'show', "await monetization.showBanner({ placement }) / hideBanner() — or useBanner(); the SDK takes the banner down whenever the policy stops allowing it"],
  [/prepare(Interstitial|RewardVideoAd|RewardInterstitialAd)|\.load\b/, 'load', "await monetization.preload('<format>') — or let useRewardedAd/useInterstitialAd preload"],
  [/import|require|package:/, 'import', 'Move the SDK import into src/monetization.provider.ts (adapter layer) and import `monetization` here instead'],
];

function siteFor(file: string, line: number | null, code: string): MigrationSite {
  const hit = REPLACEMENTS.find(([re]) => re.test(code));
  return {
    file,
    line,
    code,
    kind: hit?.[1] ?? 'other',
    replacement: hit?.[2] ?? 'Request the ad through monetization.show*() so the policy engine decides',
  };
}

/**
 * Plan how to route each direct ad-SDK use (audit UM001) through the SDK. Read-only.
 * The audit flags a file once per rule; the plan lists every direct call in a flagged file.
 */
export function planMigration(root: string): { sites: MigrationSite[]; filesScanned: number } {
  const r = audit({ root });
  const seen = new Set<string>();
  const sites: MigrationSite[] = [];
  const add = (s: MigrationSite) => {
    const key = `${s.file}:${s.line ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    sites.push(s);
  };
  const flagged = r.findings.filter((f: Finding) => f.id === 'UM001' && f.file);
  for (const f of flagged) {
    const lines = (readText(`${root}/${f.file}`) ?? '').split('\n');
    add(siteFor(f.file!, f.line ?? null, f.line ? (lines[f.line - 1] ?? '').trim() : ''));
  }
  for (const file of [...new Set(flagged.map((f) => f.file!))]) {
    const lines = (readText(`${root}/${file}`) ?? '').split('\n');
    lines.forEach((text, i) => {
      const code = text.trim();
      if (code.startsWith('//') || code.startsWith('*') || !DIRECT_SHOW_RE.test(code)) return;
      add(siteFor(file, i + 1, code));
    });
  }
  sites.sort((a, b) => a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0));
  return { sites, filesScanned: r.filesScanned };
}

/** Marker put above each site by `--apply`. Its presence makes re-runs skip the site. */
export const MIGRATION_MARKER = 'bum-migrate UM001';

export interface MigrationApplyResult {
  /** Files that were changed, relative to the root. */
  files: string[];
  /** Sites that got a new marker. */
  annotated: number;
  /** Sites that already had one (earlier run). */
  alreadyAnnotated: number;
}

/**
 * Put a TODO comment with the replacement above every planned site. It never rewrites the call
 * itself: reward handling and app flow need a person's judgement. Idempotent.
 */
export function applyMigration(root: string, sites: MigrationSite[]): MigrationApplyResult {
  const byFile = new Map<string, MigrationSite[]>();
  for (const s of sites) if (s.line) byFile.set(s.file, [...(byFile.get(s.file) ?? []), s]);
  const files: string[] = [];
  let annotated = 0;
  let alreadyAnnotated = 0;
  for (const [file, fileSites] of [...byFile].sort(([a], [b]) => a.localeCompare(b))) {
    const path = join(root, file);
    const text = readText(path);
    if (text === null) continue;
    const lines = text.split('\n');
    let changed = false;
    // Bottom-up so earlier insertions do not shift later line numbers.
    const unique = [...new Map(fileSites.map((s) => [s.line!, s])).values()].sort((a, b) => b.line! - a.line!);
    for (const s of unique) {
      const i = s.line! - 1;
      if (i < 0 || i >= lines.length) continue;
      if ((lines[i - 1] ?? '').includes(MIGRATION_MARKER)) { alreadyAnnotated++; continue; }
      const indent = /^\s*/.exec(lines[i]!)![0];
      lines.splice(i, 0, `${indent}// TODO(${MIGRATION_MARKER}): ${s.replacement}`);
      annotated++;
      changed = true;
    }
    if (changed) { writeText(path, lines.join('\n')); files.push(file); }
  }
  return { files, annotated, alreadyAnnotated };
}

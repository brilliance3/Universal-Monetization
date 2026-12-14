import { readText } from '../io.js';
import type { Finding } from '../report.js';
import { audit } from './audit.js';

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
  [/showBanner/, 'show', 'Banners are not served by the SDK yet: remove the direct banner, or keep it behind check(\'banner\') until banner support lands'],
  [/prepare(Interstitial|RewardVideoAd|RewardInterstitialAd)|\.load\b/, 'load', "await monetization.preload('<format>') — or let useRewardedAd/useInterstitialAd preload"],
  [/import|require|package:/, 'import', 'Move the SDK import into src/monetization.provider.ts (adapter layer) and import `monetization` here instead'],
];

/** Plan how to route each direct ad-SDK use (audit UM001) through the SDK. Read-only. */
export function planMigration(root: string): { sites: MigrationSite[]; filesScanned: number } {
  const r = audit({ root });
  const sites = r.findings
    .filter((f: Finding) => f.id === 'UM001' && f.file)
    .map((f): MigrationSite => {
      const text = readText(`${root}/${f.file}`) ?? '';
      const code = f.line ? (text.split('\n')[f.line - 1] ?? '').trim() : '';
      const hit = REPLACEMENTS.find(([re]) => re.test(code));
      return {
        file: f.file!,
        line: f.line ?? null,
        code,
        kind: hit?.[1] ?? 'other',
        replacement: hit?.[2] ?? 'Request the ad through monetization.show*() so the policy engine decides',
      };
    });
  return { sites, filesScanned: r.filesScanned };
}

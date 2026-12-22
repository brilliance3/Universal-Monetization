import { join } from 'node:path';
import { readJsonFile, writeText } from '../io.js';

export type DevicePlatform = 'android' | 'ios';

export interface CheckItem {
  id: string;
  platforms: DevicePlatform[];
  title: string;
  how: string;
}

/**
 * Checks that need a real device (or emulator) with Google demo ads. Automated tests
 * cannot prove these: a person runs them and records the result with `bum test --record`.
 */
export const DEVICE_CHECKLIST: readonly CheckItem[] = [
  { id: 'DEV-001', platforms: ['android', 'ios'], title: 'Only test ads are shown', how: 'Every full-screen ad shows the "Test Ad" label; no production ad unit is requested (check logcat / Xcode console for ca-app-pub-3940256099942544).' },
  { id: 'DEV-002', platforms: ['android', 'ios'], title: 'No ad request before consent', how: 'Fresh install with UMP debug geography = EEA: no ad load appears in the log before the consent form is answered; declining keeps ads off.' },
  { id: 'DEV-003', platforms: ['android', 'ios'], title: 'Consent form and privacy options entry point', how: 'The UMP form appears in EEA debug geography; the in-app privacy options button reopens it and a withdrawal stops personalised ads.' },
  { id: 'DEV-004', platforms: ['android', 'ios'], title: 'Rewarded: reward only after completion', how: 'Watch a rewarded test ad to the end → reward granted once. Close early → no reward. Rotate/background during the ad → no duplicate reward.' },
  { id: 'DEV-005', platforms: ['android', 'ios'], title: 'Interstitials never interrupt play', how: 'During gameplay, purchase, sign-in and other protected contexts no interstitial or app-open ad appears; they only appear at the configured breaks and respect cooldowns.' },
  { id: 'DEV-006', platforms: ['android', 'ios'], title: 'Audio, input and game state restored', how: 'Game audio pauses during an ad and resumes after; timers and input are restored; orientation is unchanged.' },
  { id: 'DEV-007', platforms: ['android', 'ios'], title: 'Offline and no-fill', how: 'Airplane mode: no ad UI, no error dialogs, the reward button is hidden or disabled; the app keeps working.' },
  { id: 'DEV-008', platforms: ['ios'], title: 'ATT prompt after consent', how: 'The ATT prompt appears only after the UMP step, uses the NSUserTrackingUsageDescription text, and denial still allows non-personalised ads.' },
  { id: 'DEV-009', platforms: ['android'], title: 'AdMob App ID and manifest', how: 'App launches without the "missing APPLICATION_ID" crash; the Google sample app id is used in development builds only.' },
  { id: 'DEV-010', platforms: ['android', 'ios'], title: 'Remove-ads purchase', how: 'After restore/purchase of remove-ads, forced ads stop at once; opt-in rewarded ads behave per the preset.' },
  { id: 'DEV-011', platforms: ['android', 'ios'], title: 'Banner follows the policy', how: 'With banners enabled: the test banner appears only in configured placements, never covers game controls or the safe area, disappears as soon as gameplay, purchase or sign-in starts and comes back afterwards; it is gone after remove-ads.' },
  { id: 'DEV-012', platforms: ['android', 'ios'], title: 'Consent notice at the first ad, not at launch', how: 'Fresh install: no UMP form or ATT prompt at launch and no ad SDK start in the log. The notice (UMP, then ATT on iOS) opens when the player taps a rewarded ad, or instead of the first interstitial that is due (no ad that time); ads follow from the next break. A relaunch does not show the notice again.' },
];

export interface EvidenceEntry {
  id: string;
  platform: DevicePlatform;
  result: 'pass' | 'fail';
  /** Who verified it: initials or a role. Do not record e-mail addresses. */
  verifiedBy: string;
  verifiedAt: string;
  device?: string;
  notes?: string;
}

export interface EvidenceFile {
  schemaVersion: '1.0.0';
  entries: EvidenceEntry[];
}

export const EVIDENCE_FILE = 'monetization.device-evidence.json';

export function readEvidence(root: string): { ok: true; value: EvidenceFile } | { ok: false; reason: string } {
  const f = readJsonFile(join(root, EVIDENCE_FILE));
  if (!f.ok) return f.reason === 'not found' ? { ok: true, value: { schemaVersion: '1.0.0', entries: [] } } : f;
  const v = f.value as Partial<EvidenceFile>;
  if (!Array.isArray(v.entries)) return { ok: false, reason: 'missing "entries" array' };
  const entries = v.entries.filter((e): e is EvidenceEntry =>
    typeof e === 'object' && e !== null && typeof e.id === 'string' && (e.platform === 'android' || e.platform === 'ios') && (e.result === 'pass' || e.result === 'fail') && typeof e.verifiedBy === 'string' && e.verifiedBy.trim() !== '' && typeof e.verifiedAt === 'string');
  return { ok: true, value: { schemaVersion: '1.0.0', entries } };
}

export function writeEvidence(root: string, file: EvidenceFile): void {
  writeText(join(root, EVIDENCE_FILE), JSON.stringify(file, null, 2) + '\n');
}

export type ItemStatus = 'pass' | 'fail' | 'missing-evidence';

export interface ItemResult {
  id: string;
  platform: DevicePlatform;
  title: string;
  status: ItemStatus;
  how: string;
  evidence: EvidenceEntry | null;
}

/** The latest evidence per (id, platform) decides; anything without evidence stays missing. */
export function evaluateChecklist(platforms: DevicePlatform[], evidence: EvidenceEntry[]): ItemResult[] {
  const out: ItemResult[] = [];
  for (const item of DEVICE_CHECKLIST) {
    for (const platform of item.platforms.filter((p) => platforms.includes(p))) {
      const latest = evidence.filter((e) => e.id === item.id && e.platform === platform).sort((a, b) => a.verifiedAt.localeCompare(b.verifiedAt)).at(-1) ?? null;
      out.push({ id: item.id, platform, title: item.title, how: item.how, status: latest ? latest.result : 'missing-evidence', evidence: latest });
    }
  }
  return out;
}

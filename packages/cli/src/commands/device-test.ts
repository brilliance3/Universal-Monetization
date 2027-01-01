import { join } from 'node:path';
import { readJsonFile, readText, rel, walk, writeText } from '../io.js';
import { IAP_SDKS, type Detection } from './detect.js';

export type DevicePlatform = 'android' | 'ios' | 'web';
export const DEVICE_PLATFORMS: readonly DevicePlatform[] = ['android', 'ios', 'web'];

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
  // In-app purchases (sandbox testers only). A payment sheet appearing proves nothing here: each check passes only
  // when the purchase changes what the app grants. Same ids as docs/verification-checklist.md §4.
  { id: 'IAP-001', platforms: ['android', 'ios'], title: 'Sandbox purchases only', how: 'Buy with an iOS Sandbox tester / Google Play license tester. The receipt or RevenueCat dashboard shows the sandbox environment; no real card is charged.' },
  { id: 'IAP-002', platforms: ['android', 'ios'], title: 'Purchase applies the entitlement', how: 'Right after a sandbox purchase of remove-ads (or premium): getEntitlements() reports it, forced ads and banners stop at once, without a restart.' },
  { id: 'IAP-003', platforms: ['android', 'ios'], title: 'Restore after reinstall', how: 'Reinstall, tap "Restore purchases": the entitlement comes back; with nothing to restore the app says so and grants nothing.' },
  { id: 'IAP-004', platforms: ['android', 'ios'], title: 'Offline keeps the last entitlement', how: 'Start offline after a purchase: the cached entitlement holds; a store or network error never turns ads back on for a paying user.' },
  { id: 'IAP-005', platforms: ['android', 'ios'], title: 'Expiry, cancellation and refund', how: 'Sandbox subscription: cancel → still active until expiry, then removed on the next sync (after the offline grace when offline). Refund or revoke → removed on the next sync or live update.' },
  { id: 'IAP-006', platforms: ['android', 'ios'], title: 'Live entitlement updates', how: 'With the app open, buy, renew or refund on another device (sandbox): the entitlement changes without a restart (addCustomerInfoUpdateListener).' },
  { id: 'IAP-007', platforms: ['android', 'ios'], title: 'Offline grace after expiry', how: 'Just after a subscription expiry, offline: access holds for the grace period (default 3 days), then ends. Lifetime unlocks never end.' },
  { id: 'IAP-008', platforms: ['android', 'ios'], title: 'Restore button', how: 'Settings has "Restore purchases" and it calls restorePurchases (no bum audit UM013 warning).' },
  { id: 'IAP-009', platforms: ['android', 'ios'], title: 'Account switch', how: 'Account A (premium) signs out, account B (free) signs in, online and in airplane mode: B never gets A\'s entitlement; signing back in as A restores it.' },
  { id: 'IAP-010', platforms: ['android', 'ios'], title: 'Server-side purchase record', how: 'If the app has a backend: the sandbox purchase reaches it through the verified RevenueCat webhook (Authorization header checked) marked SANDBOX, and a replayed webhook is recorded once. Skip with a note if there is no backend.' },
  { id: 'IAP-011', platforms: ['android', 'ios'], title: 'Payment sheet shows the right product', how: 'Tap the remove-ads (or premium) button as a sandbox tester: the App Store / Google Play sheet opens with the product name and the localized price of the current offering. Cancel it: nothing is granted and no error is shown. Recorded apart from IAP-002: the sheet appearing never counts as the entitlement being applied.' },
  // Web purchases (RevenueCat Web Billing). Checked in a browser in RevenueCat's sandbox (test) mode with a test card;
  // the automated fake getCustomerInfo never counts. WEB-IAP-001 (the sheet) is recorded apart from WEB-IAP-002 (the entitlement).
  { id: 'WEB-IAP-001', platforms: ['web'], title: 'Web payment sheet shows the right product', how: 'In RevenueCat sandbox (test) mode, tap remove-ads (or premium) in the browser: the RevenueCat Web Billing sheet opens with the product name and price of the current offering. Close it: nothing is granted and no error is shown. The sheet appearing never counts as the entitlement being applied.' },
  { id: 'WEB-IAP-002', platforms: ['web'], title: 'Web purchase applies the entitlement', how: 'Pay with a test card in sandbox mode: right after, getEntitlements() reports adsRemoved (or premium) and forced web ads (AdSense or GPT interstitials) stop at once, without a reload.' },
  { id: 'WEB-IAP-003', platforms: ['web'], title: 'Same entitlement in the mobile app', how: 'Sign in to the mobile app with the same app user id as the web purchase: the app shows the same entitlement (cross-platform). Skip with a note if the app has no mobile version.' },
  { id: 'WEB-IAP-004', platforms: ['web'], title: 'Web account switch', how: 'Switch to another user (purchases.changeUser, then setAccount): the previous user\'s entitlement is not shown; switching back restores it.' },
  // Web consent (IAB TCF v2.2 CMP read by adapter-tcf). Checked in a browser with the real CMP and Google's scripts;
  // the fake CMP of the unit tests never counts.
  { id: 'WEB-CMP-001', platforms: ['web'], title: 'No ad request before the CMP decision', how: 'First visit from the EEA (or with the CMP forced to show): the CMP message appears, and the network tab shows no ad script (adsbygoogle, gpt.js) and no ad request until the visitor decides.' },
  { id: 'WEB-CMP-002', platforms: ['web'], title: 'Accept all', how: 'After accepting all, getDiagnostics().consent is obtained and ads are personalised only where the preset allows it.' },
  { id: 'WEB-CMP-003', platforms: ['web'], title: 'Reject all', how: 'After rejecting all, consent is denied: no ad script, no ad request, and the reward button is hidden.' },
  { id: 'WEB-CMP-004', platforms: ['web'], title: 'Partial consent', how: 'Consent to purposes 1, 2, 7, 9 and 10 and Google (vendor 755) only: non-personalised ads. Purpose 1 refused: no third-party ads (limited ads are not used).' },
  { id: 'WEB-CMP-005', platforms: ['web'], title: 'Withdrawal', how: 'Withdraw consent from the privacy options link: ads stop from the next one on, without a reload (onChange passes the new state to setConsent).' },
  { id: 'WEB-CMP-006', platforms: ['web'], title: 'Outside the EEA', how: 'A visit where the CMP reports gdprApplies: false: consent is not_required and ads are non-personalised.' },
  { id: 'WEB-CMP-007', platforms: ['web'], title: 'Real TCData matches the adapter', how: 'Log the real CMP\'s TCData once: the field names and values the adapter reads (eventStatus, cmpStatus, purpose.consents, purpose.legitimateInterests, vendor.consents, vendor.legitimateInterests) are present as the adapter expects. Record a difference as fail with a note.' },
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
    typeof e === 'object' && e !== null && typeof e.id === 'string' && DEVICE_PLATFORMS.includes(e.platform) && (e.result === 'pass' || e.result === 'fail') && typeof e.verifiedBy === 'string' && e.verifiedBy.trim() !== '' && typeof e.verifiedAt === 'string');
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

/** The Brilliance web ad adapters (AdSense H5, GPT); `bum detect` lists the Google tags themselves as "(web)" ad SDKs. */
export const WEB_AD_ADAPTERS = ['@brilliance/monetization-adapter-adsense', '@brilliance/monetization-adapter-gpt'] as const;

/** What the project does on the web: sell (RevenueCat Web Billing) and/or show ads (AdSense, GPT). */
export interface WebUse {
  purchases: boolean;
  ads: boolean;
}

/** The Google web ad tags, as a site loads them from its own HTML or code. */
export const WEB_AD_TAGS = ['pagead2.googlesyndication.com/pagead/js/adsbygoogle.js', 'securepubads.g.doubleclick.net/tag/js/gpt.js'] as const;
const WEB_SOURCE_EXTS = new Set(['.html', '.htm', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro']);
const TEST_PATH = /(^|\/)(tests?|__tests__|e2e|spec|fixtures?)(\/|$)|\.(test|spec)\.[jt]sx?$/;

/** A Google web ad tag in the site's own HTML or code (tests and build output are not the site). */
function webAdTagInSource(root: string): boolean {
  for (const file of walk(root, WEB_SOURCE_EXTS)) {
    if (TEST_PATH.test(rel(root, file))) continue;
    const text = readText(file);
    if (text !== null && WEB_AD_TAGS.some((t) => text.includes(t))) return true;
  }
  return false;
}

export function webUse(root: string, d: Pick<Detection, 'adSdks' | 'iapSdks'>): WebUse {
  const pkg = readJsonFile(join(root, 'package.json'));
  const p = pkg.ok && typeof pkg.value === 'object' && pkg.value !== null ? (pkg.value as Record<string, Record<string, string> | undefined>) : {};
  const deps = { ...p['dependencies'], ...p['devDependencies'] };
  return {
    purchases: d.iapSdks.includes(IAP_SDKS['@revenuecat/purchases-js']!),
    ads: d.adSdks.some((s) => s.endsWith('(web)')) || WEB_AD_ADAPTERS.some((a) => a in deps) || webAdTagInSource(root),
  };
}

/**
 * Platforms evaluated when no --platform is given: android/ and ios/ folders as before, and web when the project
 * sells on the web (RevenueCat Web Billing) or shows web ads (AdSense, GPT). A web app with neither adds nothing,
 * so the result of native projects without web ads does not change.
 */
export function detectedPlatforms(d: Pick<Detection, 'platforms'>, web: WebUse = { purchases: false, ads: false }): DevicePlatform[] {
  return DEVICE_PLATFORMS.filter((p) => (p === 'web' ? web.purchases || web.ads : d.platforms[p]));
}

/**
 * Web checks that do not apply: the purchase checks (WEB-IAP) on a site that shows web ads but sells nothing on the
 * web. The consent checks (WEB-CMP) always apply once the web is evaluated, and when neither web purchases nor web
 * ads are found (web chosen with --platform) every web check applies: a project is never judged on fewer checks
 * than before.
 */
export function skippedWebChecks(web: WebUse): string[] {
  if (web.purchases || !web.ads) return [];
  return DEVICE_CHECKLIST.filter((i) => i.id.startsWith('WEB-IAP-')).map((i) => i.id);
}

export function parsePlatform(v: string | undefined): DevicePlatform | undefined | null {
  if (v === undefined) return undefined;
  return (DEVICE_PLATFORMS as readonly string[]).includes(v) ? (v as DevicePlatform) : null;
}

/** The latest evidence per (id, platform) decides; anything without evidence stays missing. */
export function evaluateChecklist(platforms: DevicePlatform[], evidence: EvidenceEntry[], skip: readonly string[] = []): ItemResult[] {
  const out: ItemResult[] = [];
  for (const item of DEVICE_CHECKLIST) {
    if (skip.includes(item.id)) continue;
    for (const platform of item.platforms.filter((p) => platforms.includes(p))) {
      const latest = evidence.filter((e) => e.id === item.id && e.platform === platform).sort((a, b) => a.verifiedAt.localeCompare(b.verifiedAt)).at(-1) ?? null;
      out.push({ id: item.id, platform, title: item.title, how: item.how, status: latest ? latest.result : 'missing-evidence', evidence: latest });
    }
  }
  return out;
}

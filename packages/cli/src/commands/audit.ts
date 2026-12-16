import { join } from 'node:path';
import { FORMAT_KEYS, isHardBlocked, validateConfig, type MonetizationConfig } from '@brilliance/monetization-config-schema';
import { readJsonFile, readText, rel, walk } from '../io.js';
import type { Finding } from '../report.js';
import { AD_SDKS, detect } from './detect.js';

const SOURCE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.dart', '.swift', '.kt', '.java', '.m']);
const ALL_EXTS = new Set([...SOURCE_EXTS, '.json', '.xml', '.plist', '.gradle', '.kts', '.yaml', '.yml', '.env', '.properties']);

/** Google's published sample publisher id — test ads only. */
const GOOGLE_TEST_PUBLISHER = '3940256099942544';
const AD_UNIT_RE = /ca-app-pub-(\d{16})[/~](\d{8,12})/g;

/** Direct ad-SDK show calls that bypass the policy engine. */
export const DIRECT_SHOW_RE = /\b(AdMob\.(showInterstitial|showRewardVideoAd|showRewardInterstitialAd|showBanner|prepareInterstitial)|InterstitialAd\.(createForAdRequest|load)|RewardedAd\.(createForAdRequest|load)|AppOpenAd\.(createForAdRequest|load)|RewardedAd\.load|InterstitialAd\.load|GADInterstitialAd|GADRewardedAd|adBreak\s*\(\s*\{|adsbygoogle\s*(?:\|\|\s*\[\]\s*\))?\s*\.push\s*\(|googletag\.(?:display|defineOutOfPageSlot)\b)/;

/** Consent API usage (Google UMP / Apple ATT / this SDK's ConsentAdapter). Ad plugins bundle UMP, so usage matters, not presence. */
/** In-app purchase usage: a store / RevenueCat SDK or an entitlement source handed to the SDK. */
const PURCHASE_RE = /createRevenueCatEntitlementSource|['"]@revenuecat\/purchases[\w-]*['"]|['"]react-native-purchases['"]|package:purchases_flutter|\bentitlementSource\s*:|\bSKPaymentQueue\b|\bBillingClient\b/;
/** A restore entry point: the SDK's restorePurchases() or a store restore call. */
const RESTORE_RE = /\brestorePurchases\s*\(|\brestoreCompletedTransactions\s*\(|\bAppStore\.sync\s*\(/;
const CONSENT_API_RE = /\b(requestConsentInfo(Update)?|showConsentForm|loadAndShowConsentFormIfRequired|AdsConsent\.|ConsentInformation|UMPConsentInformation|requestTrackingAuthorization|trackingAuthorizationStatus|ConsentAdapter|create\w*ConsentAdapter|initialConsent)\b/;

const SECRET_PATTERNS: [RegExp, string][] = [
  [/-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, 'private key'],
  [/"type"\s*:\s*"service_account"/, 'Google service-account credentials'],
  [/\bsk_live_[0-9A-Za-z]{16,}/, 'Stripe live secret key'],
  [/\bxox[bpas]-[0-9A-Za-z-]{10,}/, 'Slack token'],
  [/\bghp_[0-9A-Za-z]{36}\b/, 'GitHub token'],
];

export interface AuditOptions {
  root: string;
  configPath?: string;
}

export interface AuditResult {
  findings: Finding[];
  filesScanned: number;
  configFound: boolean;
}

/** Is this file part of an adapter / monetization integration layer that may import an ad SDK? */
function isAdapterFile(path: string): boolean {
  return /(^|\/)(adapter[s]?|adapter-[\w-]+|providers?)(\/|$)|monetization\/.*provider|\.provider\.|admob-?adapter/i.test(path);
}

function lineOf(text: string, index: number): number {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

export function audit(opts: AuditOptions): AuditResult {
  const findings: Finding[] = [];
  const root = opts.root;
  const det = detect(root);

  // --- Configuration rules ------------------------------------------------
  const configRel = opts.configPath ?? 'monetization.config.json';
  const cfgFile = readJsonFile(join(root, configRel));
  let config: MonetizationConfig | null = null;
  if (!cfgFile.ok) {
    findings.push({
      id: 'UM008', severity: cfgFile.reason === 'not found' ? 'info' : 'error', title: 'Monetization config',
      message: cfgFile.reason === 'not found' ? `${configRel} not found — the SDK will use the preset passed in code.` : `${configRel}: ${cfgFile.reason}`,
      file: configRel, remediation: 'Run `bum init --preset <id>` to create a validated config.',
    });
  } else {
    const v = validateConfig(stripSchema(cfgFile.value));
    for (const e of v.errors) findings.push({ id: 'UM004', severity: 'error', title: 'Invalid configuration', message: `${e.path || '(root)'}: ${e.message}`, file: configRel, remediation: 'Fix the value; invalid configs disable ads at runtime.' });
    for (const w of v.warnings) findings.push({ id: 'UM004', severity: 'warning', title: 'Configuration adjusted at runtime', message: `${w.path}: ${w.message}`, file: configRel });
    if (v.config) config = v.config;
  }

  if (config) {
    const isGame = ['casual-game', 'multiplayer-game'].includes(config.preset);
    if (config.formats.appOpen) findings.push({ id: 'UM005', severity: 'warning', title: 'App-open ads enabled', message: 'App-open ads interrupt app start; they are disabled by default.', file: configRel, remediation: 'Set formats.appOpen to false unless retention data supports it.' });
    if (isGame && config.formats.banner) findings.push({ id: 'UM005', severity: 'warning', title: 'Banner in a game', message: 'Banners in games risk accidental clicks and obstruct controls.', file: configRel, remediation: 'Disable formats.banner for game presets.' });
    if (config.formats.interstitial) findings.push({ id: 'UM006', severity: 'warning', title: 'Interstitial ads enabled', message: 'The rollout plan starts with rewarded ads only; enable interstitials after measuring cost recovery and retention.', file: configRel, remediation: 'Keep formats.interstitial false for the first release, then enable via Remote Config.' });
    if (config.privacy.audience === 'child_directed') {
      const on = FORMAT_KEYS.filter((k) => k !== 'houseAd' && config!.formats[k]);
      if (on.length) findings.push({ id: 'UM007', severity: 'error', title: 'Third-party ads in a child-directed app', message: `Formats ${on.join(', ')} are enabled but the audience is child_directed (they will always be blocked at runtime).`, file: configRel, remediation: 'Use the child-safe preset or disable these formats.' });
    }
    if (config.privacy.personalizedAdsDefault && !config.privacy.consentRequired) {
      findings.push({ id: 'UM009', severity: 'warning', title: 'Personalised ads without consent gate', message: 'personalizedAdsDefault is true while consentRequired is false.', file: configRel, remediation: 'Require consent (GDPR/ePrivacy) before personalised ads.' });
    }
    if (config.ai?.enabled && !config.ai.dataSharingConsentRequired) {
      findings.push({ id: 'UM014', severity: 'warning', title: 'AI data sharing without permission', message: 'ai.dataSharingConsentRequired is false: user content may reach a third-party AI provider without explicit permission (App Store Review Guideline 5.1.2(i)).', file: configRel, remediation: 'Set ai.dataSharingConsentRequired to true and ask before the first AI request (monetization.ai.setDataSharingConsent).' });
    }
    for (const k of FORMAT_KEYS) {
      for (const ctx of config.placements[k] ?? []) {
        const userInitiated = k === 'rewarded';
        if (isHardBlocked(ctx, k === 'appOpen' ? 'app_open' : 'interstitial', userInitiated)) {
          findings.push({ id: 'UM010', severity: 'warning', title: 'Ineffective placement', message: `placements.${k} includes "${ctx}", which the safety floor always blocks.`, file: configRel, remediation: `Remove "${ctx}" from placements.${k}.` });
        }
      }
    }
  }

  // --- Source rules -------------------------------------------------------
  const files = walk(root, ALL_EXTS);
  let consentApiSeen = false;
  let purchaseSeen: { file: string; line: number } | null = null;
  let restoreSeen = false;
  for (const file of files) {
    const text = readText(file);
    if (text === null) continue;
    const r = rel(root, file);
    const isSource = SOURCE_EXTS.has(r.slice(r.lastIndexOf('.')));
    const isTest = /(^|\/)(tests?|__tests__|e2e|spec)(\/|$)|\.(test|spec)\.[jt]sx?$/.test(r);

    for (const [re, what] of SECRET_PATTERNS) {
      const m = re.exec(text);
      if (m) findings.push({ id: 'UM003', severity: 'error', title: 'Secret in repository', message: `Looks like a ${what}. Server secrets must never ship in a client bundle or repository.`, file: r, line: lineOf(text, m.index), remediation: 'Remove it, rotate the credential, and load it server-side (e.g. Cloud Functions secrets).' });
    }

    for (const m of text.matchAll(AD_UNIT_RE)) {
      if (m[1] === GOOGLE_TEST_PUBLISHER) continue;
      if (isSource && !isTest) {
        findings.push({ id: 'UM002', severity: 'warning', title: 'Production ad id in source code', message: `Production AdMob id ca-app-pub-${m[1]!.slice(0, 4)}… is hard-coded. Development builds could request live ads (invalid traffic risk).`, file: r, line: lineOf(text, m.index ?? 0), remediation: 'Keep production ids in build-time config and use Google test ids whenever testMode is true.' });
      } else if (isTest) {
        findings.push({ id: 'UM002', severity: 'error', title: 'Production ad id in tests', message: 'Automated tests must never request real ads.', file: r, line: lineOf(text, m.index ?? 0), remediation: 'Use the Mock Provider or Google test ids in tests.' });
      }
    }

    if (isSource && CONSENT_API_RE.test(text)) consentApiSeen = true;
    if (!isSource || isAdapterFile(r)) continue;
    if (!isTest) {
      const p = PURCHASE_RE.exec(text);
      if (p && !purchaseSeen) purchaseSeen = { file: r, line: lineOf(text, p.index) };
      if (RESTORE_RE.test(text)) restoreSeen = true;
    }
    for (const sdk of Object.keys(AD_SDKS)) {
      const idx = text.indexOf(`'${sdk}'`) >= 0 ? text.indexOf(`'${sdk}'`) : text.indexOf(`"${sdk}"`) >= 0 ? text.indexOf(`"${sdk}"`) : text.indexOf(`package:${sdk}`);
      if (idx >= 0 && /import|require|package:/.test(text.slice(Math.max(0, idx - 40), idx + 10))) {
        findings.push({ id: 'UM001', severity: 'error', title: 'Ad SDK used outside the adapter layer', message: `${AD_SDKS[sdk]} is imported directly by app code, which lets ads bypass the Policy Engine.`, file: r, line: lineOf(text, idx), remediation: 'Move SDK calls into a provider adapter and request ads via monetization.showRewarded()/showInterstitial().' });
      }
    }
    const direct = DIRECT_SHOW_RE.exec(text);
    if (direct) findings.push({ id: 'UM001', severity: 'error', title: 'Direct ad display call', message: `\`${direct[0]}\` shows/loads ads without the Policy Engine.`, file: r, line: lineOf(text, direct.index), remediation: 'Route through the SDK (`showInterstitial`, `showRewarded`).' });
    const prod = /testMode\s*:\s*false\b/.exec(text);
    if (prod && !isTest) findings.push({ id: 'UM011', severity: 'warning', title: 'Hard-coded production mode', message: '`testMode: false` is hard-coded; development builds would request live ads.', file: r, line: lineOf(text, prod.index), remediation: 'Derive testMode from the build environment (e.g. `testMode: !import.meta.env.PROD`).' });
  }

  if (det.adSdks.length > 0 && det.consentSdks.length === 0 && !consentApiSeen) {
    findings.push({ id: 'UM012', severity: 'warning', title: 'No consent flow detected', message: `Ad SDKs found (${det.adSdks.join(', ')}) but no consent API usage (Google UMP / ATT) in source.`, remediation: 'Integrate Google UMP (GDPR) and ATT (iOS) via a ConsentAdapter before requesting ads.' });
  }

  if (purchaseSeen && !restoreSeen) {
    findings.push({ id: 'UM013', severity: 'warning', title: 'No way to restore purchases', message: 'In-app purchases are used but nothing calls restorePurchases(). The App Store requires a restore mechanism for restorable purchases (Review Guideline 3.1.1).', file: purchaseSeen.file, line: purchaseSeen.line, remediation: 'Add a "Restore purchases" button (e.g. in settings or the paywall) that calls monetization.restorePurchases().' });
  }

  findings.sort((a, b) => sevRank(a.severity) - sevRank(b.severity) || a.id.localeCompare(b.id) || (a.file ?? '').localeCompare(b.file ?? ''));
  return { findings, filesScanned: files.length, configFound: cfgFile.ok };
}

function sevRank(s: Finding['severity']): number {
  return s === 'error' ? 0 : s === 'warning' ? 1 : 2;
}

export function stripSchema(v: unknown): unknown {
  if (typeof v !== 'object' || v === null) return v;
  const { $schema: _s, ...rest } = v as Record<string, unknown>;
  return rest;
}

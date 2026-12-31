import { join } from 'node:path';
import type { PresetId } from '@brilliance/monetization-config-schema';
import { exists, readJsonFile, readText } from '../io.js';

/** Ad SDK package / artifact names (aligned with brilliance3/app-publisher detection). */
export const AD_SDKS: Record<string, string> = {
  '@capacitor-community/admob': 'AdMob (Capacitor)',
  'react-native-google-mobile-ads': 'AdMob (React Native)',
  'expo-ads-admob': 'AdMob (Expo, deprecated)',
  'google_mobile_ads': 'AdMob (Flutter)',
  'com.google.android.gms:play-services-ads': 'AdMob (Android)',
  'Google-Mobile-Ads-SDK': 'AdMob (iOS CocoaPods)',
  'react-native-applovin-max': 'AppLovin MAX',
  'unity-ads': 'Unity Ads',
  '@react-native-firebase/admob': 'AdMob (RN Firebase, legacy)',
  'adsbygoogle.js': 'AdSense (web)',
  'securepubads.g.doubleclick.net/tag/js/gpt.js': 'Google Publisher Tag (web)',
};

export const IAP_SDKS: Record<string, string> = {
  'cordova-plugin-purchase': 'cordova-plugin-purchase',
  '@revenuecat/purchases-capacitor': 'RevenueCat (Capacitor)',
  '@revenuecat/purchases-js': 'RevenueCat (Web)',
  'react-native-purchases': 'RevenueCat (React Native)',
  'react-native-iap': 'react-native-iap',
  'expo-in-app-purchases': 'expo-in-app-purchases',
  'in_app_purchase': 'in_app_purchase (Flutter)',
  '@brilliance3/foundation-subscription': 'Brilliance foundation-subscription',
};

export const CONSENT_SDKS: Record<string, string> = {
  'UserMessagingPlatform': 'Google UMP',
  'user-messaging-platform': 'Google UMP',
  'expo-tracking-transparency': 'Apple ATT (Expo)',
  'app_tracking_transparency': 'Apple ATT (Flutter)',
};

export const DETECT_FILES = [
  'package.json', 'capacitor.config.ts', 'capacitor.config.json', 'app.json', 'app.config.ts', 'app.config.js', 'pubspec.yaml', 'firebase.json',
  'android/app/src/main/AndroidManifest.xml', 'ios/App/App/Info.plist', 'ios/Runner/Info.plist', 'ios/Podfile', 'ios/App/Podfile',
  'android/app/build.gradle', 'android/app/build.gradle.kts', 'monetization.config.json',
] as const;

export interface Detection {
  filesFound: string[];
  packageManager: 'pnpm' | 'npm' | 'yarn' | 'bun' | 'flutter' | null;
  frameworks: string[];
  platforms: { web: boolean; ios: boolean; android: boolean };
  firebase: { used: boolean; services: string[] };
  adSdks: string[];
  iapSdks: string[];
  consentSdks: string[];
  testTools: string[];
  monetizationConfig: string | null;
  suggestedPreset: PresetId;
  presetReason: string;
}

function deps(pkg: unknown): Record<string, string> {
  if (typeof pkg !== 'object' || pkg === null) return {};
  const p = pkg as Record<string, Record<string, string> | undefined>;
  return { ...p['dependencies'], ...p['devDependencies'], ...p['peerDependencies'] };
}

export function detect(root: string): Detection {
  const filesFound = DETECT_FILES.filter((f) => exists(join(root, f)));
  const pkgJson = readJsonFile(join(root, 'package.json'));
  const pkg = pkgJson.ok ? pkgJson.value : null;
  const d = deps(pkg);
  const has = (name: string) => name in d;
  const blob = [
    ...Object.keys(d),
    readText(join(root, 'pubspec.yaml')) ?? '',
    readText(join(root, 'android/app/build.gradle')) ?? '',
    readText(join(root, 'android/app/build.gradle.kts')) ?? '',
    readText(join(root, 'ios/Podfile')) ?? '',
    readText(join(root, 'ios/App/Podfile')) ?? '',
    // Web ad tags are loaded from HTML, not package.json.
    readText(join(root, 'index.html')) ?? '',
    readText(join(root, 'public/index.html')) ?? '',
  ].join('\n');
  const mentions = (name: string) => has(name) || blob.includes(name);

  const frameworks: string[] = [];
  if (has('react')) frameworks.push('react');
  if (has('vite')) frameworks.push('vite');
  if (has('next')) frameworks.push('next');
  if (has('@capacitor/core')) frameworks.push('capacitor');
  if (has('react-native')) frameworks.push('react-native');
  if (has('expo')) frameworks.push('expo');
  if (exists(join(root, 'pubspec.yaml'))) frameworks.push('flutter');
  for (const g of ['phaser', 'pixi.js', 'three', 'matter-js', '@react-three/fiber', 'kaboom']) if (has(g)) frameworks.push(g);

  const firebaseServices = new Set<string>();
  for (const [dep, svc] of [['firebase', 'web-sdk'], ['@capacitor-firebase/analytics', 'analytics'], ['@react-native-firebase/app', 'rn-sdk'], ['@react-native-firebase/remote-config', 'remote-config'], ['firebase_core', 'flutter-sdk'], ['firebase_remote_config', 'remote-config']] as const) {
    if (mentions(dep)) firebaseServices.add(svc);
  }
  const fbJson = readJsonFile(join(root, 'firebase.json'));
  if (fbJson.ok && typeof fbJson.value === 'object' && fbJson.value) for (const k of Object.keys(fbJson.value)) firebaseServices.add(k);

  const testTools = ['vitest', 'jest', '@playwright/test', 'playwright', 'cypress', 'detox', 'flutter_test'].filter(mentions);
  const lock = (f: string) => exists(join(root, f));
  const packageManager = lock('pnpm-lock.yaml') ? 'pnpm' : lock('yarn.lock') ? 'yarn' : lock('bun.lockb') || lock('bun.lock') ? 'bun' : lock('package-lock.json') ? 'npm' : exists(join(root, 'pubspec.yaml')) ? 'flutter' : pkg ? 'npm' : null;

  const { preset, reason } = suggestPreset(pkg, d, blob);
  return {
    filesFound: [...filesFound],
    packageManager,
    frameworks,
    platforms: {
      web: has('react') || has('vite') || has('next') || has('vue') || exists(join(root, 'index.html')),
      ios: exists(join(root, 'ios')),
      android: exists(join(root, 'android')),
    },
    firebase: { used: firebaseServices.size > 0, services: [...firebaseServices].sort() },
    adSdks: Object.entries(AD_SDKS).filter(([k]) => mentions(k)).map(([, v]) => v),
    iapSdks: Object.entries(IAP_SDKS).filter(([k]) => mentions(k)).map(([, v]) => v),
    consentSdks: [...new Set(Object.entries(CONSENT_SDKS).filter(([k]) => mentions(k)).map(([, v]) => v))],
    testTools,
    monetizationConfig: exists(join(root, 'monetization.config.json')) ? 'monetization.config.json' : null,
    suggestedPreset: preset,
    presetReason: reason,
  };
}

function suggestPreset(pkg: unknown, d: Record<string, string>, blob: string): { preset: PresetId; reason: string } {
  const p = (pkg ?? {}) as { name?: string; description?: string; keywords?: string[] };
  const text = [p.name, p.description, ...(p.keywords ?? [])].join(' ').toLowerCase();
  const has = (n: string) => n in d || blob.includes(n);
  if (/\b(kids?|child|children|toddler|preschool)\b/.test(text)) return { preset: 'child-safe', reason: 'package metadata mentions children — confirm the audience explicitly' };
  if (['socket.io-client', 'colyseus.js', '@colyseus/sdk', 'peerjs', 'firebase/database'].some(has) && /game/.test(text + Object.keys(d).join(' '))) {
    return { preset: 'multiplayer-game', reason: 'real-time networking dependency in a game project' };
  }
  if (['phaser', 'pixi.js', 'three', 'matter-js', 'kaboom', '@react-three/fiber', 'flame'].some(has) || /\b(game|puzzle|arcade)\b/.test(text)) {
    return { preset: 'casual-game', reason: 'game engine dependency or game keywords' };
  }
  if (['openai', '@anthropic-ai/sdk', '@google/genai', '@google/generative-ai', 'ai'].some((n) => n in d)) return { preset: 'ai-service', reason: 'LLM SDK dependency' };
  if (/\b(edu|education|quiz|learn|study|exam|csat)\b/.test(text)) return { preset: 'education-app', reason: 'education keywords in package metadata' };
  if (/\b(community|forum|social|feed|chat)\b/.test(text)) return { preset: 'community-app', reason: 'community keywords in package metadata' };
  return { preset: 'utility-app', reason: 'default for apps without game/AI/education signals' };
}

export function detectText(d: Detection): string {
  const yes = (b: boolean) => (b ? 'yes' : 'no');
  return [
    `Package manager : ${d.packageManager ?? 'unknown'}`,
    `Frameworks      : ${d.frameworks.join(', ') || 'none detected'}`,
    `Platforms       : web=${yes(d.platforms.web)} ios=${yes(d.platforms.ios)} android=${yes(d.platforms.android)}`,
    `Firebase        : ${d.firebase.used ? d.firebase.services.join(', ') : 'not used'}`,
    `Ad SDKs         : ${d.adSdks.join(', ') || 'none'}`,
    `IAP SDKs        : ${d.iapSdks.join(', ') || 'none'}`,
    `Consent SDKs    : ${d.consentSdks.join(', ') || 'none'}`,
    `Test tools      : ${d.testTools.join(', ') || 'none'}`,
    `Config          : ${d.monetizationConfig ?? 'monetization.config.json not found'}`,
    `Suggested preset: ${d.suggestedPreset} (${d.presetReason})`,
  ].join('\n');
}

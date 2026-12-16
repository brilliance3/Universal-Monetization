// Single source used to (re)write presets/*.json. Edit here, then run `pnpm presets:sync`.
const base = {
  schemaVersion: '1.0.0',
  enabled: true,
  privacy: {
    audience: 'general',
    childDirectedAdsEnabled: false,
    unknownAgeMode: 'restricted',
    personalizedAdsDefault: false,
    consentRequired: true,
    allowHouseAdsForChildren: false,
  },
  entitlements: { keepRewardedForPremium: true, hideHouseAdsForPremium: false },
  failSafe: { allowAppUsageWithoutAds: true, disableAdsOnInvalidConfig: true },
};
const off = { rewarded: false, interstitial: false, banner: false, native: false, appOpen: false, rewardedInterstitial: false, houseAd: false };
const casualFrequency = {
  minimumCompletedSessions: 3,
  minimumUsageSeconds: 600,
  interstitialCooldownSeconds: 600,
  maxInterstitialPerDay: 3,
  maxInterstitialPerSession: 2,
  maxRewardedPerDay: 5,
  rewardedCooldownSeconds: 0,
};
const commonBlocked = ['app_start', 'gameplay', 'game_paused', 'multiplayer_active', 'screen_mirroring', 'payment_active', 'authentication', 'background', 'unknown'];

export const presets = {
  'casual-game': {
    ...base, preset: 'casual-game', mode: 'minimal',
    formats: { ...off, rewarded: true, houseAd: true },
    frequency: casualFrequency,
    placements: {
      interstitial: ['game_completed', 'level_completed', 'multiplayer_completed'],
      rewarded: ['home', 'game_completed', 'game_failed'],
      houseAd: ['home', 'game_completed'],
    },
    blockedContexts: commonBlocked,
  },
  'multiplayer-game': {
    ...base, preset: 'multiplayer-game', mode: 'minimal',
    formats: { ...off, rewarded: true, houseAd: true },
    frequency: { ...casualFrequency, maxInterstitialPerSession: 1, maxRewardedPerDay: 3 },
    placements: {
      interstitial: ['multiplayer_completed'],
      // Rewards are cosmetic / single-player only: never offered around competitive matches.
      rewarded: ['home'],
      houseAd: ['home'],
    },
    blockedContexts: commonBlocked,
  },
  'utility-app': {
    ...base, preset: 'utility-app', mode: 'minimal',
    formats: { ...off, houseAd: true },
    frequency: { ...casualFrequency, minimumCompletedSessions: 5, maxInterstitialPerDay: 2, maxInterstitialPerSession: 1 },
    placements: {
      interstitial: ['content_completed'],
      rewarded: ['home', 'idle'],
      banner: ['home', 'idle'],
      houseAd: ['home', 'idle'],
    },
    blockedContexts: [...commonBlocked, 'editor_active', 'ai_processing'],
  },
  'community-app': {
    ...base, preset: 'community-app', mode: 'minimal',
    formats: { ...off, houseAd: true },
    frequency: { ...casualFrequency, minimumCompletedSessions: 5, maxInterstitialPerDay: 2, maxInterstitialPerSession: 1 },
    placements: {
      interstitial: ['content_completed'],
      rewarded: ['home'],
      banner: ['content_browsing', 'home'],
      native: ['content_browsing'],
      houseAd: ['home', 'content_browsing'],
    },
    blockedContexts: [...commonBlocked, 'editor_active'],
  },
  'education-app': {
    ...base, preset: 'education-app', mode: 'rewarded_only',
    formats: { ...off, houseAd: true },
    frequency: { ...casualFrequency, maxInterstitialPerDay: 2, maxInterstitialPerSession: 1, maxRewardedPerDay: 3 },
    placements: {
      interstitial: ['learning_completed'],
      rewarded: ['home', 'learning_completed'],
      houseAd: ['home', 'learning_completed'],
    },
    blockedContexts: [...commonBlocked, 'learning_active'],
  },
  'ai-service': {
    ...base, preset: 'ai-service', mode: 'rewarded_only',
    formats: { ...off, rewarded: true, houseAd: true },
    frequency: { ...casualFrequency, maxRewardedPerDay: 3, rewardedCooldownSeconds: 60 },
    placements: {
      interstitial: ['content_completed'],
      rewarded: ['home', 'content_completed'],
      houseAd: ['home'],
    },
    blockedContexts: [...commonBlocked, 'ai_processing', 'editor_active'],
    // AI usage: a bounded free tier (cost ceiling per free user), a paid tier unlocked by the
    // `ai_plus` entitlement, and a few server-verified rewarded top-ups for free users only.
    // Content goes to a third-party AI provider only after explicit permission (App Store 5.1.2(i)).
    ai: {
      enabled: true,
      unitLabel: 'request',
      freeTier: 'free',
      tiers: [
        { id: 'free', dailyQuota: 20, monthlyQuota: 300 },
        { id: 'plus', entitlement: 'ai_plus', dailyQuota: 300, monthlyQuota: 5000 },
      ],
      rewardedTopUp: { enabled: true, unitsPerAd: 3, maxPerDay: 3 },
      dataSharingConsentRequired: true,
    },
  },
  'child-safe': {
    ...base, preset: 'child-safe', mode: 'disabled',
    privacy: { ...base.privacy, audience: 'child_directed' },
    entitlements: { keepRewardedForPremium: false, hideHouseAdsForPremium: true },
    formats: { ...off },
    frequency: { ...casualFrequency, maxInterstitialPerDay: 0, maxInterstitialPerSession: 0, maxRewardedPerDay: 0 },
    placements: {},
    blockedContexts: [...APP_CONTEXTS_ALL()],
  },
};

function APP_CONTEXTS_ALL() {
  return ['app_start', 'home', 'idle', 'gameplay', 'game_paused', 'game_completed', 'game_failed', 'level_completed',
    'multiplayer_active', 'multiplayer_completed', 'screen_mirroring', 'content_browsing', 'content_completed',
    'editor_active', 'learning_active', 'learning_completed', 'ai_processing', 'payment_active', 'authentication',
    'background', 'unknown'];
}

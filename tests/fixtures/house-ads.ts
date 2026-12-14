import type { HouseAdCatalog } from '@brilliance/monetization-house-ads';

export const catalog: HouseAdCatalog = {
  schemaVersion: '1.0.0',
  items: [
    { id: 'puzzlory', title: 'Puzzlory', body: 'Puzzles made from your own photos', cta: 'Try it', url: 'https://example.com/puzzlory', weight: 3, childSafe: true },
    { id: 'premium', title: 'Go ad-free', url: '/store/premium', hideIfOwned: ['premium', 'remove_ads'], contexts: ['home', 'level_completed'] },
    { id: 'ko-only', title: '한국어 전용', url: 'https://example.com/ko', locales: ['ko'] },
    { id: 'android', title: 'Android app', url: 'https://example.com/a', platforms: ['android'], maxPerDay: 1 },
    { id: 'season', title: 'Winter event', url: '/events/winter', startsAt: '2026-12-01T00:00:00Z', endsAt: '2027-01-01T00:00:00Z' },
  ],
};

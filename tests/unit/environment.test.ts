import { describe, expect, it } from 'vitest';
import { adTestMode, ageSignalFromRange } from '@brilliance/monetization';

describe('adTestMode', () => {
  it('serves live ads only for a production build with live ads switched on', () => {
    expect(adTestMode({ isProductionBuild: true, liveAdsEnabled: true })).toBe(false);
    expect(adTestMode({ isProductionBuild: true })).toBe(true);
    expect(adTestMode({ isProductionBuild: true, liveAdsEnabled: false })).toBe(true);
    expect(adTestMode({ isProductionBuild: false, liveAdsEnabled: true })).toBe(true);
    expect(adTestMode({ isProductionBuild: 'true' as unknown as boolean, liveAdsEnabled: true })).toBe(true);
  });
});

describe('ageSignalFromRange', () => {
  it('maps ranges conservatively', () => {
    expect(ageSignalFromRange({ lowerBound: 18, upperBound: null })).toBe('adult');
    expect(ageSignalFromRange({ lowerBound: 16 })).toBe('adult');
    expect(ageSignalFromRange({ lowerBound: 13, upperBound: 17 })).toBe('under_age_of_consent');
    expect(ageSignalFromRange({ lowerBound: 9, upperBound: 12 })).toBe('child');
    expect(ageSignalFromRange({ lowerBound: 0, upperBound: 12 })).toBe('child');
    // Overlapping child ages counts as a child.
    expect(ageSignalFromRange({ lowerBound: null, upperBound: 20 })).toBe('child');
    expect(ageSignalFromRange({ lowerBound: 10, upperBound: 15 })).toBe('child');
  });

  it('follows local thresholds; the age of consent is never below the child age', () => {
    expect(ageSignalFromRange({ lowerBound: 13, upperBound: 17 }, { ageOfConsent: 13 })).toBe('adult');
    expect(ageSignalFromRange({ lowerBound: 14 }, { childUnder: 16, ageOfConsent: 13 })).toBe('child');
    expect(ageSignalFromRange({ lowerBound: 16 }, { childUnder: 16, ageOfConsent: 13 })).toBe('adult');
  });

  it('is unknown without a readable range', () => {
    expect(ageSignalFromRange(null)).toBe('unknown');
    expect(ageSignalFromRange(undefined)).toBe('unknown');
    expect(ageSignalFromRange({})).toBe('unknown');
    expect(ageSignalFromRange({ lowerBound: null, upperBound: null })).toBe('unknown');
    expect(ageSignalFromRange({ lowerBound: -1, upperBound: 12 })).toBe('unknown');
    expect(ageSignalFromRange({ lowerBound: 18, upperBound: Number.NaN })).toBe('unknown');
    expect(ageSignalFromRange({ lowerBound: 18, upperBound: 13 })).toBe('unknown');
    expect(ageSignalFromRange({ lowerBound: '18' as unknown as number })).toBe('unknown');
  });
});

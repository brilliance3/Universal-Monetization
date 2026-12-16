import { describe, expect, it } from 'vitest';
import { selectAdStack } from '../../examples/capacitor-game/src/ad-stack';

// The Capacitor example picks its ad network per platform from one build.
describe('examples/capacitor-game selectAdStack', () => {
  it.each(['android', 'ios'] as const)('%s → AdMob with UMP consent, whatever the AdSense id', (platform) => {
    for (const adsenseClient of [undefined, '', 'ca-pub-1234567890123456']) {
      const s = selectAdStack({ platform, adsenseClient });
      expect(s).toMatchObject({ ads: 'admob', consent: 'ump', platform });
      expect(s.adsenseClient).toBeUndefined();
    }
  });

  it('web with a valid client id → AdSense with the page CMP (TCF)', () => {
    expect(selectAdStack({ platform: 'web', adsenseClient: ' ca-pub-1234567890123456 ' })).toMatchObject({
      ads: 'adsense',
      consent: 'tcf',
      adsenseClient: 'ca-pub-1234567890123456',
    });
  });

  it('web without a client id → mock ads and the demo consent dialog', () => {
    for (const adsenseClient of [undefined, '', '   ']) {
      expect(selectAdStack({ platform: 'web', adsenseClient })).toMatchObject({ ads: 'mock', consent: 'app-dialog' });
    }
  });

  it('a malformed client id never reaches AdSense', () => {
    for (const adsenseClient of ['pub-1234567890123456', 'ca-pub-123', 'ca-pub-12345678901234567', 'ca-app-pub-1234567890123456~1', 'ca-pub-1234567890123456/1']) {
      const s = selectAdStack({ platform: 'web', adsenseClient });
      expect(s.ads).toBe('mock');
      expect(s.note).toMatch(/not a ca-pub/);
    }
  });

  it('an unknown platform is treated as web', () => {
    expect(selectAdStack({ platform: 'electron' }).ads).toBe('mock');
    expect(selectAdStack({ platform: 'electron', adsenseClient: 'ca-pub-1234567890123456' }).ads).toBe('adsense');
  });
});

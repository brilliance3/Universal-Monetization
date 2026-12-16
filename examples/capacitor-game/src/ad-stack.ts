/**
 * Which ad network and consent source to use on this platform. A pure function, so it can be
 * tested without any ad SDK; `monetization.provider.ts` turns the answer into adapters.
 *
 * | Platform        | Ads                                   | Consent                          |
 * | --------------- | ------------------------------------- | -------------------------------- |
 * | android / ios   | AdMob (Google demo units in test mode) | Google UMP, then ATT on iOS      |
 * | web + client id | AdSense H5 Games Ads (test ads)        | the page's TCF v2.2 CMP          |
 * | web, no id      | mock provider (no network)             | the app's demo dialog            |
 *
 * The AdSense client id (`ca-pub-…`) is a public publisher id, not a secret. It comes from the
 * build environment (`VITE_ADSENSE_CLIENT`), so the example ships without anyone's account.
 */
export type AdNetwork = 'admob' | 'adsense' | 'mock';
export type ConsentSource = 'ump' | 'tcf' | 'app-dialog';

export interface AdStack {
  ads: AdNetwork;
  consent: ConsentSource;
  /** Set for AdMob only. */
  platform?: 'android' | 'ios';
  /** Set for AdSense only. */
  adsenseClient?: string;
  /** Why this stack was chosen; shown in the example's diagnostics panel. */
  note: string;
}

export interface AdStackInput {
  /** `Capacitor.getPlatform()`: 'android' | 'ios' | 'web' (anything else is treated as web). */
  platform: string;
  /** `import.meta.env.VITE_ADSENSE_CLIENT`; empty or missing means no AdSense on the web. */
  adsenseClient?: string | undefined;
}

const ADSENSE_CLIENT = /^ca-pub-\d{16}$/;

export function selectAdStack({ platform, adsenseClient }: AdStackInput): AdStack {
  if (platform === 'android' || platform === 'ios') {
    return { ads: 'admob', consent: 'ump', platform, note: `${platform}: AdMob test ads, Google UMP consent` };
  }
  const client = adsenseClient?.trim() ?? '';
  if (client === '') {
    return { ads: 'mock', consent: 'app-dialog', note: 'web: mock ads (set VITE_ADSENSE_CLIENT for AdSense test ads)' };
  }
  if (!ADSENSE_CLIENT.test(client)) {
    // A typo must not send requests under a wrong id; fall back to mock and say why.
    return { ads: 'mock', consent: 'app-dialog', note: 'web: mock ads (VITE_ADSENSE_CLIENT is not a ca-pub-<16 digits> id)' };
  }
  return { ads: 'adsense', consent: 'tcf', adsenseClient: client, note: 'web: AdSense H5 test ads, TCF CMP consent' };
}

import { describe, expect, it, vi } from 'vitest';
import { GOOGLE_VENDOR_ID, consentFromTcData, createTcfConsentAdapter } from '@brilliance/monetization-adapter-tcf';
import type { ConsentState } from '@brilliance/monetization-config-schema';
import { FakeCmp, acceptAll, rejectAll } from '../fixtures/fake-tcf.js';

const fast = { cmpLoadTimeoutMs: 120, userDecisionWaitMs: 80, privacyOptionsWaitMs: 80 };

describe('consentFromTcData', () => {
  it('allows personalised ads only with purposes 1, 3, 4 and the Google vendor', () => {
    expect(consentFromTcData(acceptAll())).toEqual({ status: 'obtained', canRequestAds: true, personalizedAdsAllowed: true, attStatus: 'not_applicable', privacyOptionsRequired: true });
  });

  it('serves non-personalised ads when purposes 3 or 4 are refused', () => {
    const d = acceptAll();
    d.purpose!.consents!['3'] = false;
    expect(consentFromTcData(d)).toMatchObject({ status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false });
  });

  it('accepts legitimate interest for purposes 2, 7, 9, 10 and the vendor, but never for purpose 1', () => {
    const d = acceptAll({
      purpose: { consents: { '1': true, '3': true, '4': true }, legitimateInterests: { '2': true, '7': true, '9': true, '10': true } },
      vendor: { consents: {}, legitimateInterests: { [String(GOOGLE_VENDOR_ID)]: true } },
    });
    expect(consentFromTcData(d)).toMatchObject({ canRequestAds: true, personalizedAdsAllowed: true });
    expect(consentFromTcData({ ...d, purpose: { consents: { '3': true, '4': true }, legitimateInterests: { '1': true, '2': true, '7': true, '9': true, '10': true } } }))
      .toMatchObject({ status: 'denied', canRequestAds: false, personalizedAdsAllowed: false });
  });

  it.each([
    ['purpose 1', (d: ReturnType<typeof acceptAll>) => { d.purpose!.consents!['1'] = false; }],
    ['purpose 7', (d: ReturnType<typeof acceptAll>) => { d.purpose!.consents!['7'] = false; }],
    ['purpose 10', (d: ReturnType<typeof acceptAll>) => { d.purpose!.consents!['10'] = false; }],
    ['the Google vendor', (d: ReturnType<typeof acceptAll>) => { d.vendor!.consents![String(GOOGLE_VENDOR_ID)] = false; }],
  ])('blocks all third-party ads without %s', (_name, change) => {
    const d = acceptAll();
    change(d);
    expect(consentFromTcData(d)).toMatchObject({ status: 'denied', canRequestAds: false, personalizedAdsAllowed: false });
  });

  it('maps rejection, no decision yet, outside GDPR, unknown scope and CMP errors', () => {
    expect(consentFromTcData(rejectAll())).toMatchObject({ status: 'denied', canRequestAds: false });
    expect(consentFromTcData(rejectAll({ tcString: '' }))).toMatchObject({ status: 'required', canRequestAds: false });
    expect(consentFromTcData({ gdprApplies: false })).toEqual({ status: 'not_required', canRequestAds: true, personalizedAdsAllowed: false, attStatus: 'not_applicable', privacyOptionsRequired: false });
    expect(consentFromTcData({ tcString: 'x' })).toMatchObject({ status: 'unknown', canRequestAds: false });
    expect(consentFromTcData(acceptAll({ cmpStatus: 'error' }))).toMatchObject({ status: 'unknown', canRequestAds: false });
    expect(consentFromTcData({ gdprApplies: true })).toMatchObject({ status: 'required', canRequestAds: false });
  });
});

describe('TCF consent adapter', () => {
  it('reads a stored decision from the CMP', async () => {
    const cmp = new FakeCmp(acceptAll({ eventStatus: 'tcloaded' }));
    const adapter = createTcfConsentAdapter({ ...fast, window: cmp.window() });
    expect(adapter.id).toBe('tcf');
    expect(adapter.showPrivacyOptions).toBeUndefined();
    await expect(adapter.gather()).resolves.toMatchObject({ status: 'obtained', canRequestAds: true });
    // A second gather reuses the one listener.
    await expect(adapter.gather()).resolves.toMatchObject({ status: 'obtained' });
    expect(cmp.calls).toEqual(['addEventListener:2']);
  });

  it('returns "not required" outside GDPR as soon as the CMP says so', async () => {
    const cmp = new FakeCmp({ gdprApplies: false, cmpStatus: 'loaded', eventStatus: 'cmpuishown' });
    await expect(createTcfConsentAdapter({ ...fast, window: cmp.window() }).gather()).resolves.toMatchObject({ status: 'not_required', canRequestAds: true });
  });

  it('waits for the user while the form is shown, and reports the decision', async () => {
    const cmp = new FakeCmp({ gdprApplies: true, cmpStatus: 'loaded', eventStatus: 'cmpuishown' });
    const adapter = createTcfConsentAdapter({ ...fast, userDecisionWaitMs: 1000, window: cmp.window() });
    const p = adapter.gather();
    await new Promise((r) => setTimeout(r, 10));
    cmp.emit(acceptAll());
    await expect(p).resolves.toMatchObject({ status: 'obtained', canRequestAds: true });
  });

  it('returns "required" (no ads) when the user has not decided in time, and passes the later decision to onChange', async () => {
    const cmp = new FakeCmp({ gdprApplies: true, cmpStatus: 'loaded', eventStatus: 'cmpuishown' });
    const changes: ConsentState[] = [];
    const adapter = createTcfConsentAdapter({ ...fast, window: cmp.window(), onChange: (s) => changes.push(s) });
    await expect(adapter.gather()).resolves.toEqual({ status: 'required', canRequestAds: false, personalizedAdsAllowed: false, attStatus: 'not_applicable', privacyOptionsRequired: true });
    cmp.emit(rejectAll());
    cmp.emit(acceptAll());
    expect(changes.map((c) => c.status)).toEqual(['denied', 'obtained']);
  });

  it('a throwing onChange does not break consent handling', async () => {
    const cmp = new FakeCmp(acceptAll({ eventStatus: 'tcloaded' }));
    const adapter = createTcfConsentAdapter({ ...fast, window: cmp.window(), onChange: () => { throw new Error('app bug'); } });
    await adapter.gather();
    expect(() => cmp.emit(rejectAll())).not.toThrow();
    await expect(adapter.gather()).resolves.toMatchObject({ status: 'denied' });
  });

  it('waits for a CMP that loads late, and fails safe without one', async () => {
    const win: { __tcfapi?: FakeCmp['api'] } = {};
    const cmp = new FakeCmp(acceptAll({ eventStatus: 'tcloaded' }));
    setTimeout(() => { win.__tcfapi = cmp.api; }, 60);
    await expect(createTcfConsentAdapter({ ...fast, window: win }).gather()).resolves.toMatchObject({ status: 'obtained' });
    await expect(createTcfConsentAdapter({ ...fast, cmpLoadTimeoutMs: 30, window: {} }).gather()).resolves.toMatchObject({ status: 'unknown', canRequestAds: false });
  });

  it('uses globalThis by default', async () => {
    const g = globalThis as { __tcfapi?: unknown };
    const cmp = new FakeCmp(acceptAll({ eventStatus: 'tcloaded' }));
    g.__tcfapi = cmp.api;
    try {
      await expect(createTcfConsentAdapter(fast).gather()).resolves.toMatchObject({ status: 'obtained' });
    } finally {
      delete g.__tcfapi;
    }
  });

  it('fails safe when the CMP throws, reports failure, never answers or errors', async () => {
    const throwing = new FakeCmp(acceptAll());
    throwing.throwOnCall = true;
    await expect(createTcfConsentAdapter({ ...fast, window: throwing.window() }).gather()).resolves.toMatchObject({ status: 'unknown', canRequestAds: false });

    const failing = new FakeCmp(acceptAll());
    failing.failCallbacks = true;
    await expect(createTcfConsentAdapter({ ...fast, window: failing.window() }).gather()).resolves.toMatchObject({ status: 'unknown', canRequestAds: false });

    const silent = { __tcfapi: vi.fn() };
    await expect(createTcfConsentAdapter({ ...fast, window: silent }).gather()).resolves.toMatchObject({ status: 'unknown' });

    const broken = new FakeCmp(acceptAll({ cmpStatus: 'error', eventStatus: undefined }));
    await expect(createTcfConsentAdapter({ ...fast, window: broken.window() }).gather()).resolves.toMatchObject({ status: 'unknown', canRequestAds: false });
  });

  it('opens privacy options through the app and returns the new choice', async () => {
    const cmp = new FakeCmp(acceptAll({ eventStatus: 'tcloaded' }));
    const open = vi.fn(() => setTimeout(() => cmp.emit(rejectAll()), 5));
    const adapter = createTcfConsentAdapter({ ...fast, window: cmp.window(), openPrivacyOptions: open });
    await adapter.gather();
    await expect(adapter.showPrivacyOptions!()).resolves.toMatchObject({ status: 'denied', canRequestAds: false });
    expect(open).toHaveBeenCalledOnce();
  });

  it('keeps the last state when the user closes privacy options without a choice, and fails safe on errors', async () => {
    const cmp = new FakeCmp(acceptAll({ eventStatus: 'tcloaded' }));
    const adapter = createTcfConsentAdapter({ ...fast, window: cmp.window(), openPrivacyOptions: () => undefined });
    await expect(adapter.showPrivacyOptions!()).resolves.toMatchObject({ status: 'obtained' });

    const bad = createTcfConsentAdapter({ ...fast, window: cmp.window(), openPrivacyOptions: () => { throw new Error('no cmp ui'); } });
    await expect(bad.showPrivacyOptions!()).resolves.toMatchObject({ status: 'obtained' });
    const none = createTcfConsentAdapter({ ...fast, cmpLoadTimeoutMs: 10, window: {}, openPrivacyOptions: () => undefined });
    await expect(none.showPrivacyOptions!()).resolves.toMatchObject({ status: 'unknown' });
    const neverLoaded = createTcfConsentAdapter({ ...fast, window: { __tcfapi: vi.fn() }, openPrivacyOptions: () => { throw new Error('x'); } });
    await expect(neverLoaded.showPrivacyOptions!()).resolves.toMatchObject({ status: 'unknown' });
    const empty = createTcfConsentAdapter({ ...fast, window: { __tcfapi: vi.fn() }, openPrivacyOptions: () => undefined });
    await expect(empty.showPrivacyOptions!()).resolves.toMatchObject({ status: 'unknown' });
  });
});

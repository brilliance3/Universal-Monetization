import 'dart:convert';
import 'dart:io';

import 'package:brilliance_monetization_admob/brilliance_monetization_admob.dart';
import 'package:brilliance_monetization_policy/session.dart';
import 'package:flutter_test/flutter_test.dart';

import 'fake_backend.dart';

const required = UmpInfo(consentStatus: 'required', canRequestAds: false, formAvailable: true, privacyOptions: 'unknown');
const accepted = UmpInfo(consentStatus: 'obtained', canRequestAds: true, formAvailable: true, privacyOptions: 'required');
const declined = UmpInfo(consentStatus: 'obtained', canRequestAds: false, formAvailable: true, privacyOptions: 'required');
const notRequired = UmpInfo(consentStatus: 'not_required', canRequestAds: true, formAvailable: false, privacyOptions: 'not_required');

class FakeAtt {
  String status;
  int requests = 0;
  FakeAtt(this.status);
  TrackingAuthorization get api => TrackingAuthorization(status: () async => status, request: () async {
        requests++;
        status = 'authorized';
      });
}

void main() {
  test('required: the form is shown and the decision read back', () async {
    final b = FakeBackend()
      ..consent = required
      ..afterForm = accepted;
    final a = UmpConsentAdapter(backend: b, platform: 'android');
    final s = await a.gather(underAgeOfConsent: false);
    expect([s.status, s.canRequestAds, s.personalizedAdsAllowed, s.attStatus], ['obtained', true, true, 'not_applicable']);
    expect(b.calls, ['updateConsentInfo', 'showConsentForm']);
    expect(a.privacyOptionsRequired, isTrue);
  });

  test('a declined form means no ads', () async {
    final b = FakeBackend()
      ..consent = required
      ..afterForm = declined;
    final s = await UmpConsentAdapter(backend: b, platform: 'android').gather(underAgeOfConsent: false);
    expect([s.canRequestAds, s.personalizedAdsAllowed], [false, false]);
  });

  test('not required: no form', () async {
    final b = FakeBackend()..consent = notRequired;
    final s = await UmpConsentAdapter(backend: b, platform: 'android').gather(underAgeOfConsent: false);
    expect([s.status, s.canRequestAds], ['not_required', true]);
    expect(b.calls, ['updateConsentInfo']);
  });

  test('showFormIfRequired: false leaves the form to the app', () async {
    final b = FakeBackend()..consent = required;
    final s = await UmpConsentAdapter(backend: b, platform: 'android', showFormIfRequired: false).gather(underAgeOfConsent: false);
    expect([s.status, s.canRequestAds], ['required', false]);
    expect(b.calls, ['updateConsentInfo']);
  });

  test('under age of consent and debug settings reach UMP', () async {
    final b = FakeBackend()..consent = notRequired;
    await UmpConsentAdapter(backend: b, platform: 'android', debugGeography: 1, testDeviceIds: ['D']).gather(underAgeOfConsent: true);
    expect(b.updateArgs, {'underAgeOfConsent': true, 'debugGeography': 1, 'testDeviceIds': ['D']});
  });

  group('ATT (iOS)', () {
    test('asked once ads may be requested and ATT is undecided', () async {
      final att = FakeAtt('not_determined');
      final b = FakeBackend()..consent = notRequired;
      final s = await UmpConsentAdapter(backend: b, platform: 'ios', tracking: att.api).gather(underAgeOfConsent: false);
      expect([att.requests, s.attStatus], [1, 'authorized']);
    });

    test('not asked without ad consent, for minors, or when already answered', () async {
      for (final (info, underAge, status) in [(declined, false, 'not_determined'), (notRequired, true, 'not_determined'), (notRequired, false, 'denied')]) {
        final att = FakeAtt(status);
        final b = FakeBackend()..consent = info;
        final s = await UmpConsentAdapter(backend: b, platform: 'ios', tracking: att.api).gather(underAgeOfConsent: underAge);
        expect(att.requests, 0);
        expect(s.attStatus, status);
      }
    });

    test('without an ATT implementation the status is not_determined (no IDFA)', () async {
      final b = FakeBackend()..consent = notRequired;
      final s = await UmpConsentAdapter(backend: b, platform: 'ios').gather(underAgeOfConsent: false);
      expect(s.attStatus, 'not_determined');
    });
  });

  test('other platforms report unknown consent without calling UMP', () async {
    final b = FakeBackend();
    final s = await UmpConsentAdapter(backend: b, platform: 'web').gather(underAgeOfConsent: false);
    expect([s.status, s.canRequestAds], ['unknown', false]);
    expect(b.calls, isEmpty);
  });

  test('privacy options: the form opens and a withdrawal is returned', () async {
    final b = FakeBackend()
      ..consent = accepted
      ..afterPrivacyForm = declined;
    final a = UmpConsentAdapter(backend: b, platform: 'android');
    await a.gather(underAgeOfConsent: false);
    final s = await a.showPrivacyOptions();
    expect(s.canRequestAds, isFalse);
    expect(b.calls, ['updateConsentInfo', 'showPrivacyOptionsForm', 'updateConsentInfo']);
  });

  group('through the session', () {
    Monetization session(FakeBackend b, UmpConsentAdapter a) => Monetization(
          appId: 'flutter-admob-consent',
          config: SessionConfig.fromJson(jsonDecode(File('../../presets/casual-game.json').readAsStringSync()) as Map<String, Object?>),
          provider: AdMobProvider(backend: b, platform: 'android'),
          consent: a,
          age: 'adult',
        );

    test('a UMP error leaves consent unknown and the SDK uninitialised', () async {
      final b = FakeBackend()..updateError = StateError('offline');
      final m = session(b, UmpConsentAdapter(backend: b, platform: 'android'));
      final init = await m.initialize();
      expect(init.providerStatus, 'deferred');
      expect(m.consent.status, 'unknown');
      expect(b.calls, ['updateConsentInfo']);
    });

    test('consent from the form starts the SDK; withdrawal through privacy options stops ads', () async {
      final b = FakeBackend()
        ..consent = required
        ..afterForm = accepted
        ..afterPrivacyForm = declined;
      final a = UmpConsentAdapter(backend: b, platform: 'android');
      final m = session(b, a);
      expect((await m.initialize()).providerStatus, 'ready');
      m.setContext('home');
      expect((await m.showRewarded(const RewardSpec(type: 'coins', amount: 10))).rewardOutcome, 'granted');
      m.setConsent(await a.showPrivacyOptions());
      final r = await m.showRewarded(const RewardSpec(type: 'coins', amount: 10));
      expect([r.status, r.decision.code], ['blocked', 'CONSENT_REQUIRED']);
      expect(b.calls.where((c) => c.startsWith('load')).length, 1);
    });
  });
}

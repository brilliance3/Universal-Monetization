import 'dart:convert';
import 'dart:io';

import 'package:brilliance_monetization_admob/brilliance_monetization_admob.dart';
import 'package:brilliance_monetization_policy/policy.dart';
import 'package:brilliance_monetization_policy/session.dart';
import 'package:flutter_test/flutter_test.dart';

import 'fake_backend.dart';

const obtained = ConsentState(status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false);
const personalizedConsent = ConsentState(status: 'obtained', canRequestAds: true, personalizedAdsAllowed: true);

Map<String, Object?> preset([void Function(Map<String, Object?>)? edit]) {
  final j = jsonDecode(File('../../presets/casual-game.json').readAsStringSync()) as Map<String, Object?>;
  edit?.call(j);
  return j;
}

/// casual-game with interstitials on and no new-user wait, so interstitial paths can be reached.
Map<String, Object?> interstitials() => preset((j) {
      j['mode'] = 'balanced';
      (j['formats'] as Map<String, Object?>)['interstitial'] = true;
      final f = j['frequency'] as Map<String, Object?>;
      f['minimumCompletedSessions'] = 0;
      f['minimumUsageSeconds'] = 0;
    });

AdRequestOptions opts({bool personalized = false, bool child = false, bool underAge = false, bool testMode = true}) =>
    AdRequestOptions(personalized: personalized, childDirectedTreatment: child, underAgeOfConsent: underAge, testMode: testMode);

ProviderConfig cfg({bool testMode = true, AdRequestOptions? o}) => ProviderConfig(appId: 'test', testMode: testMode, requestOptions: o ?? opts(testMode: testMode));

AdRequest req(String format, {String id = 'r1', String? placement, AdRequestOptions? o}) =>
    AdRequest(placementId: placement ?? '$format:home', format: format, requestId: id, options: o ?? opts());

AdMobProvider provider(FakeBackend b, {String platform = 'android', Map<String, String> adUnits = const {}, List<String> devices = const []}) =>
    AdMobProvider(
      backend: b,
      platform: platform,
      adUnits: adUnits,
      testDeviceIds: devices,
      loadTimeout: const Duration(milliseconds: 100),
      maxShow: const Duration(milliseconds: 300),
      rewardGrace: const Duration(milliseconds: 40),
    );

Monetization session(FakeBackend b, {Map<String, Object?>? config, ConsentState? consent = obtained, ConsentAdapter? adapter, String age = 'adult'}) =>
    Monetization(
      appId: 'flutter-admob-test',
      config: SessionConfig.fromJson(config ?? preset()),
      provider: provider(b),
      consent: adapter,
      initialConsent: adapter == null ? consent : null,
      age: age,
    );

void main() {
  group('ad units', () {
    test('test mode always uses Google demo units, on each platform', () async {
      for (final platform in ['android', 'ios']) {
        final b = FakeBackend();
        final p = provider(b, platform: platform, adUnits: {'rewarded': 'ca-app-pub-1111111111111111/1'});
        await p.initialize(cfg());
        await p.show(req('rewarded'));
        await p.show(req('interstitial'));
        expect(b.loads.map((l) => l.adUnitId), [admobTestAdUnits[platform]!['rewarded'], admobTestAdUnits[platform]!['interstitial']]);
        expect(b.loads.every((l) => l.adUnitId.startsWith('ca-app-pub-3940256099942544/')), isTrue);
      }
    });

    test('production mode uses the placement unit, then the format unit; none configured means unsupported', () async {
      final b = FakeBackend();
      final p = provider(b, adUnits: {'rewarded': 'unit-format', 'rewarded:shop': 'unit-shop'});
      await p.initialize(cfg(testMode: false));
      expect(p.supports('rewarded'), isTrue);
      expect(p.supports('interstitial'), isFalse);
      await p.show(req('rewarded', placement: 'rewarded:shop', o: opts(testMode: false)));
      await p.show(req('rewarded', placement: 'rewarded:home', o: opts(testMode: false)));
      expect(b.loads.map((l) => l.adUnitId), ['unit-shop', 'unit-format']);
      expect((await p.show(req('interstitial'))).status, 'failed');
    });

    test('other platforms and formats are not supported', () async {
      final b = FakeBackend();
      final web = provider(b, platform: 'web');
      await web.initialize(cfg());
      expect(web.supports('rewarded'), isFalse);
      expect((await web.show(req('rewarded'))).status, 'unsupported');
      final android = provider(b);
      for (final f in ['banner', 'app_open', 'native', 'house_ad']) {
        expect(android.supports(f), isFalse, reason: f);
      }
      expect(b.calls, isEmpty);
    });
  });

  group('initialize', () {
    test('passes child-directed and under-age tags; test devices only in test mode', () async {
      final b = FakeBackend();
      await provider(b, devices: ['DEVICE']).initialize(cfg(o: opts(child: true, underAge: true)));
      expect(b.initArgs, {'childDirected': true, 'underAgeOfConsent': true, 'testDeviceIds': ['DEVICE']});
      await provider(b, devices: ['DEVICE']).initialize(cfg(testMode: false, o: opts(testMode: false)));
      expect(b.initArgs, {'childDirected': false, 'underAgeOfConsent': false, 'testDeviceIds': <String>[]});
    });
  });

  group('rewarded', () {
    test('reward then dismissal completes with the reward', () async {
      final b = FakeBackend();
      final p = provider(b);
      await p.initialize(cfg());
      final r = await p.show(req('rewarded'));
      expect([r.status, r.impressionRecorded, r.rewardEarned], ['completed', true, true]);
      expect(b.ads.single.shows, 1);
    });

    test('dismissal without a reward is dismissed, after the grace period', () async {
      final b = FakeBackend()..script('rewarded', [const LoadScript('ok', ['showed', 'impression', 'dismissed'])]);
      final p = provider(b);
      await p.initialize(cfg());
      final sw = Stopwatch()..start();
      final r = await p.show(req('rewarded'));
      expect([r.status, r.impressionRecorded, r.rewardEarned], ['dismissed', true, false]);
      expect(sw.elapsedMilliseconds, greaterThanOrEqualTo(35));
    });

    test('a reward delivered just after the dismissal still counts', () async {
      final b = FakeBackend()..script('rewarded', [const LoadScript('ok', ['showed', 'dismissed', 'wait:10', 'reward'])]);
      final p = provider(b);
      await p.initialize(cfg());
      final r = await p.show(req('rewarded'));
      expect([r.status, r.rewardEarned], ['completed', true]);
    });

    test('failures: failed to show, show() throwing, no end reported, load error, load timeout', () async {
      final b = FakeBackend()
        ..script('rewarded', [
          const LoadScript('ok', ['fail']),
          const LoadScript('ok', ['throw']),
          const LoadScript('ok', ['silent']),
          const LoadScript('error'),
          const LoadScript('hang'),
        ]);
      final p = provider(b);
      await p.initialize(cfg());
      final results = [for (var i = 0; i < 5; i++) await p.show(req('rewarded', id: 'r$i'))];
      expect(results.map((r) => r.status), everyElement('failed'));
      expect(results.map((r) => r.impressionRecorded), everyElement(isFalse));
      expect(results.map((r) => r.rewardEarned), everyElement(isFalse));
      expect(results[2].reason, contains('did not report'));
      expect(results[4].reason, contains('timed out'));
    });

    test('an ad that loads after its timeout is released', () async {
      final b = FakeBackend()..script('rewarded', [const LoadScript('hang')]);
      final p = provider(b);
      await p.initialize(cfg());
      expect((await p.show(req('rewarded'))).status, 'failed');
      final late = FakeAd(const []);
      b.hanging.single.complete(late);
      await Future<void>.delayed(Duration.zero);
      expect(late.disposed, isTrue);
    });

    test('no fill is reported as no_fill, not as a failure', () async {
      final b = FakeBackend()..script('rewarded', [const LoadScript('nofill')]);
      final p = provider(b);
      await p.initialize(cfg());
      final r = await p.show(req('rewarded'));
      expect([r.status, r.impressionRecorded], ['no_fill', false]);
    });

    test('an ad is shown once; the next show loads a new one', () async {
      final b = FakeBackend();
      final p = provider(b);
      await p.initialize(cfg());
      await p.preload(req('rewarded'));
      await p.show(req('rewarded'));
      await p.show(req('rewarded'));
      expect(b.calls.where((c) => c == 'load:rewarded').length, 2);
      expect(b.ads.map((a) => a.shows), [1, 1]);
    });
  });

  group('personalisation', () {
    test('non-personalised unless the policy allows it; a non-personalised ad may serve a personalised request', () async {
      final b = FakeBackend();
      final p = provider(b);
      await p.initialize(cfg());
      await p.preload(req('rewarded'));
      await p.show(req('rewarded', o: opts(personalized: true)));
      expect(b.loads.map((l) => l.nonPersonalized), [true]);
    });

    test('a personalised ad never serves a non-personalised request', () async {
      final b = FakeBackend();
      final p = provider(b);
      await p.initialize(cfg());
      await p.preload(req('rewarded', o: opts(personalized: true)));
      await p.show(req('rewarded'));
      expect(b.loads.map((l) => l.nonPersonalized), [false, true]);
      expect(b.ads.first.disposed, isTrue);
      expect(b.ads.first.shows, 0);
    });
  });

  group('readiness', () {
    test('rewarded may load on demand; interstitials must be preloaded', () async {
      final b = FakeBackend();
      final p = provider(b);
      await p.initialize(cfg());
      expect(await p.isReady('rewarded'), isTrue);
      expect(await p.isReady('interstitial'), isFalse);
      await p.preload(req('interstitial'));
      expect(await p.isReady('interstitial'), isTrue);
      expect(b.calls, ['initialize', 'load:interstitial']);
    });

    test('destroy releases loaded ads', () async {
      final b = FakeBackend();
      final p = provider(b);
      await p.initialize(cfg());
      await p.preload(req('interstitial'));
      await p.destroy();
      expect(await p.isReady('interstitial'), isFalse);
    });
  });

  group('through the session (policy first)', () {
    test('no SDK call before consent; the reward is granted once consent arrives', () async {
      final b = FakeBackend();
      final m = session(b, consent: null);
      await m.initialize();
      m.setContext('home');
      final blocked = await m.showRewarded(const RewardSpec(type: 'coins', amount: 10));
      expect([blocked.status, blocked.decision.code], ['blocked', 'CONSENT_REQUIRED']);
      expect(b.calls, isEmpty);
      m.setConsent(obtained);
      var granted = 0;
      final r = await m.showRewarded(const RewardSpec(type: 'coins', amount: 10), onReward: (_) => granted++);
      expect([r.status, r.rewardOutcome, granted], ['completed', 'granted', 1]);
      expect(b.calls, ['initialize', 'load:rewarded']);
      expect(b.loads.single.nonPersonalized, isTrue);
    });

    test('children: the SDK is never initialised and nothing is requested', () async {
      final b = FakeBackend();
      final m = session(b, age: 'child');
      await m.initialize();
      m.setContext('home');
      final r = await m.showRewarded(const RewardSpec(type: 'coins', amount: 10));
      expect(r.decision.code, 'CHILD_PROTECTION');
      expect(b.calls, isEmpty);
    });

    test('unsafe contexts never reach the SDK', () async {
      final b = FakeBackend();
      final m = session(b, config: interstitials());
      await m.initialize();
      for (final c in ['gameplay', 'payment_active', 'multiplayer_active', 'background']) {
        m.setContext(c);
        expect((await m.show('interstitial')).status, 'blocked', reason: c);
      }
      expect(b.calls, ['initialize']);
    });

    test('interstitial: not loaded on demand, shown after the session preloads it, then held back', () async {
      final b = FakeBackend();
      final m = session(b, config: interstitials());
      await m.initialize();
      m.setContext('game_completed');
      final first = await m.show('interstitial');
      expect([first.status, first.decision.code], ['blocked', 'PROVIDER_NOT_READY']);
      expect(b.calls, ['initialize']);
      expect(await m.preload('interstitial'), isTrue);
      expect(b.calls, ['initialize', 'load:interstitial']);
      expect(b.loads.single.nonPersonalized, isTrue);
      final shown = await m.show('interstitial');
      expect(shown.status, 'completed');
      final again = await m.show('interstitial');
      expect(again.status, 'blocked');
      expect(b.calls.where((c) => c.startsWith('load')).length, 1);
    });

    test('the session preload is gated like a show: no consent, unsafe context or child means no load', () async {
      final b = FakeBackend();
      final m = session(b, config: interstitials(), consent: null);
      await m.initialize();
      m.setContext('game_completed');
      expect(await m.preload('interstitial'), isFalse);
      m.setConsent(obtained);
      m.setContext('gameplay');
      expect(await m.preload('interstitial'), isFalse);
      expect(b.calls.where((c) => c.startsWith('load')), isEmpty);
      final child = FakeBackend();
      final c = session(child, config: interstitials(), age: 'child');
      await c.initialize();
      c.setContext('game_completed');
      expect(await c.preload('interstitial'), isFalse);
      expect(child.calls, isEmpty);
    });

    test('no fill surfaces as NO_FILL and is not counted as an impression', () async {
      final b = FakeBackend()..script('rewarded', [const LoadScript('nofill'), const LoadScript('ok')]);
      final m = session(b, consent: personalizedConsent);
      await m.initialize();
      m.setContext('home');
      final r = await m.showRewarded(const RewardSpec(type: 'coins', amount: 10));
      expect([r.status, r.decision.code, r.rewardOutcome], ['no_fill', 'NO_FILL', 'not_earned']);
      final next = await m.showRewarded(const RewardSpec(type: 'coins', amount: 10));
      expect(next.rewardOutcome, 'granted');
    });

    test('three failures suspend the provider (circuit breaker)', () async {
      final b = FakeBackend()..script('rewarded', List.filled(3, const LoadScript('ok', ['fail'])));
      final m = session(b);
      await m.initialize();
      m.setContext('home');
      for (var i = 0; i < 3; i++) {
        expect((await m.showRewarded(const RewardSpec(type: 'coins', amount: 10))).status, 'failed');
      }
      final r = await m.showRewarded(const RewardSpec(type: 'coins', amount: 10));
      expect([r.status, r.decision.code], ['blocked', 'PROVIDER_NOT_READY']);
      expect(b.calls.where((c) => c.startsWith('load')).length, 3);
    });
  });

  test('isNoFill: platform codes and messages', () {
    expect(isNoFill('android', 3, ''), isTrue);
    expect(isNoFill('ios', 1, ''), isTrue);
    expect(isNoFill('android', 1, 'Internal error'), isFalse);
    expect(isNoFill('ios', 3, 'Request Error: No ad to show.'), isTrue);
    expect(isNoFill('android', 0, 'Publisher data not found'), isFalse);
  });
}

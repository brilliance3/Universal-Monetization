import 'dart:async';

import 'package:brilliance_monetization_admob/brilliance_monetization_admob.dart';

/// What one load does: `ok` (then the ad plays [events]), `nofill`, `error`, `hang`.
class LoadScript {
  final String outcome;

  /// Events the ad reports when shown, in order: showed, impression, reward, dismissed, fail,
  /// throw (show() throws), silent (nothing; the provider's guard must end it), wait:<ms>.
  final List<String> events;
  const LoadScript(this.outcome, [this.events = const ['showed', 'impression', 'reward', 'dismissed']]);
}

class FakeAd implements LoadedFullScreenAd {
  final List<String> events;
  bool disposed = false;
  int shows = 0;
  FakeAd(this.events);

  @override
  Future<void> show(FullScreenAdListener l) async {
    shows++;
    if (events.contains('throw')) throw StateError('fake: show refused');
    unawaited(() async {
      for (final e in events) {
        if (e.startsWith('wait:')) {
          await Future<void>.delayed(Duration(milliseconds: int.parse(e.substring(5))));
          continue;
        }
        switch (e) {
          case 'showed':
            l.onShowed();
          case 'impression':
            l.onImpression();
          case 'reward':
            l.onReward();
          case 'dismissed':
            l.onDismissed();
          case 'fail':
            l.onFailedToShow('fake: failed to show');
        }
      }
    }());
  }

  @override
  Future<void> dispose() async => disposed = true;
}

class FakeBackend implements AdMobBackend {
  final List<String> calls = [];
  final Map<String, List<LoadScript>> scripts = {};
  final List<FakeAd> ads = [];
  final List<Completer<LoadedFullScreenAd>> hanging = [];
  Map<String, Object?>? initArgs;
  final List<({String format, String adUnitId, bool nonPersonalized})> loads = [];

  // UMP state
  UmpInfo consent = const UmpInfo(consentStatus: 'unknown', canRequestAds: false, formAvailable: false, privacyOptions: 'unknown');
  UmpInfo? afterForm;
  UmpInfo? afterPrivacyForm;
  Object? updateError;
  Map<String, Object?>? updateArgs;

  void script(String format, List<LoadScript> s) => (scripts[format] ??= []).addAll(s);

  @override
  Future<void> initialize({required bool childDirected, required bool underAgeOfConsent, required List<String> testDeviceIds}) async {
    calls.add('initialize');
    initArgs = {'childDirected': childDirected, 'underAgeOfConsent': underAgeOfConsent, 'testDeviceIds': testDeviceIds};
  }

  @override
  Future<LoadedFullScreenAd> load({required String format, required String adUnitId, required bool nonPersonalized}) async {
    calls.add('load:$format');
    loads.add((format: format, adUnitId: adUnitId, nonPersonalized: nonPersonalized));
    final queue = scripts[format];
    final s = queue != null && queue.isNotEmpty ? queue.removeAt(0) : const LoadScript('ok');
    switch (s.outcome) {
      case 'nofill':
        throw const AdMobLoadError(3, 'No fill', noFill: true);
      case 'error':
        throw const AdMobLoadError(0, 'Internal error', noFill: false);
      case 'hang':
        final c = Completer<LoadedFullScreenAd>();
        hanging.add(c);
        return c.future;
      default:
        final ad = FakeAd(s.events);
        ads.add(ad);
        return ad;
    }
  }

  @override
  Future<void> updateConsentInfo({required bool underAgeOfConsent, int? debugGeography, List<String> testDeviceIds = const []}) async {
    calls.add('updateConsentInfo');
    updateArgs = {'underAgeOfConsent': underAgeOfConsent, 'debugGeography': debugGeography, 'testDeviceIds': testDeviceIds};
    final e = updateError;
    if (e != null) throw e;
  }

  @override
  Future<UmpInfo> readConsentInfo() async => consent;

  @override
  Future<void> showConsentFormIfRequired() async {
    calls.add('showConsentForm');
    consent = afterForm ?? consent;
  }

  @override
  Future<void> showPrivacyOptionsForm() async {
    calls.add('showPrivacyOptionsForm');
    consent = afterPrivacyForm ?? consent;
  }
}

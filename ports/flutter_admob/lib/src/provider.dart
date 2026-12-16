import 'dart:async';

import 'package:brilliance_monetization_policy/policy.dart';
import 'package:brilliance_monetization_policy/session.dart';

import 'backend.dart';

/// Google's public demo ad units. Test mode always uses these, whatever the app configured.
const Map<String, Map<String, String>> admobTestAdUnits = {
  'android': {
    'rewarded': 'ca-app-pub-3940256099942544/5224354917',
    'interstitial': 'ca-app-pub-3940256099942544/1033173712',
  },
  'ios': {
    'rewarded': 'ca-app-pub-3940256099942544/1712485313',
    'interstitial': 'ca-app-pub-3940256099942544/4411468910',
  },
};

const Set<String> _formats = {'rewarded', 'interstitial'};

class _Loaded {
  final LoadedFullScreenAd ad;
  final String adUnitId;
  final bool personalized;
  _Loaded(this.ad, this.adUnitId, this.personalized);
}

/// AdMob provider for the Dart session (`Monetization`). It never decides *whether* to show an ad:
/// the session's policy engine does that before calling [show]. It applies the request options it is
/// given (non-personalised ads, child-directed and under-age tags, test mode) and reports outcomes from
/// the SDK's full-screen callbacks. Formats: `rewarded`, `interstitial`. Methods never throw from
/// [show]; the session times out and catches the others.
class AdMobProvider implements MonetizationProvider {
  final AdMobBackend backend;

  /// `android` or `ios`. Any other platform supports no format.
  final String platform;

  /// Production ad unit ids by format, or by placement id. Ignored in test mode. Public ids only.
  final Map<String, String> adUnits;

  /// Devices registered as AdMob test devices (test mode only).
  final List<String> testDeviceIds;

  /// Load a rewarded ad when the user asks for it if none is preloaded. Forced formats
  /// (interstitial) are never loaded on demand: they must not delay the app.
  final bool loadOnDemand;
  final Duration loadTimeout;

  /// Settle a show as failed if the SDK never reports the end (below the session's 120 s).
  final Duration maxShow;

  /// After a rewarded ad is dismissed without a reward, wait this long for a late reward callback.
  final Duration rewardGrace;

  AdMobProvider({
    required this.backend,
    required this.platform,
    this.adUnits = const {},
    this.testDeviceIds = const [],
    this.loadOnDemand = true,
    this.loadTimeout = const Duration(seconds: 15),
    this.maxShow = const Duration(seconds: 110),
    this.rewardGrace = const Duration(milliseconds: 500),
  });

  ProviderConfig? _config;
  final Map<String, _Loaded> _loaded = {};
  final Map<String, Future<bool>> _loading = {};

  @override
  String get id => 'admob';

  bool get _native => platform == 'android' || platform == 'ios';
  bool get _testMode => _config?.testMode ?? true;

  String? _adUnitFor(String format, [String? placementId]) {
    if (!_native || !_formats.contains(format)) return null;
    if (_testMode) return admobTestAdUnits[platform]![format];
    return (placementId == null ? null : adUnits[placementId]) ?? adUnits[format];
  }

  bool _personalizedOf(AdRequestOptions? o) => (o ?? _config?.requestOptions)?.personalized == true;

  @override
  Future<void> initialize(ProviderConfig config) async {
    _config = config;
    if (!_native) return;
    final ro = config.requestOptions;
    await backend.initialize(
      childDirected: ro.childDirectedTreatment,
      underAgeOfConsent: ro.underAgeOfConsent,
      testDeviceIds: config.testMode ? testDeviceIds : const [],
    );
  }

  @override
  bool supports(String format) => _native && _formats.contains(format) && _adUnitFor(format) != null;

  @override
  Future<bool> isReady(String format) async {
    if (_adUnitFor(format) == null) return false;
    if (_loaded.containsKey(format)) return true;
    return format == 'rewarded' && loadOnDemand;
  }

  @override
  Future<void> preload(AdRequest request) async {
    if (!_formats.contains(request.format)) return;
    await _load(request.format, request);
  }

  /// Resolves false on no fill (not a provider fault); throws on SDK errors and timeouts.
  Future<bool> _load(String format, AdRequest request) {
    final adUnitId = _adUnitFor(format, request.placementId);
    if (adUnitId == null) return Future.error(StateError('no AdMob ad unit configured for $format'));
    final personalized = _personalizedOf(request.options);
    final current = _loaded[format];
    // A non-personalised ad may serve a personalised request; never the other way round.
    if (current != null && current.adUnitId == adUnitId && (!current.personalized || personalized)) return Future.value(true);
    final inflight = _loading[format];
    if (inflight != null) return inflight;
    if (current != null) {
      _loaded.remove(format);
      current.ad.dispose();
    }
    final call = backend.load(format: format, adUnitId: adUnitId, nonPersonalized: !personalized);
    final f = call.timeout(loadTimeout, onTimeout: () {
      // The SDK may still deliver the ad later: release it then.
      call.then((ad) => ad.dispose(), onError: (Object _) {});
      throw TimeoutException('AdMob $format load timed out', loadTimeout);
    }).then((ad) {
      _loaded[format] = _Loaded(ad, adUnitId, personalized);
      return true;
    }, onError: (Object e) {
      if (e is AdMobLoadError && e.noFill) return false;
      throw e;
    }).whenComplete(() {
      // A block body: returning the removed future (this one) would make whenComplete wait on itself.
      _loading.remove(format);
    });
    _loading[format] = f;
    return f;
  }

  @override
  Future<AdResult> show(AdRequest request) async {
    AdResult result(String status, {bool impression = false, bool reward = false, String? reason}) =>
        AdResult(requestId: request.requestId, status: status, impressionRecorded: impression, rewardEarned: reward, reason: reason);
    final format = request.format;
    if (!_native || !_formats.contains(format)) return result('unsupported', reason: 'AdMob provider does not support $format here');

    bool ready;
    try {
      ready = await _load(format, request);
    } catch (e) {
      return result('failed', reason: '$e');
    }
    if (!ready) return result('no_fill', reason: 'no ad available');
    final loaded = _loaded.remove(format)!; // full-screen ads are single-use
    final rewardBased = format == 'rewarded';

    var showed = false;
    var impression = false;
    var rewardEarned = false;
    var dismissed = false;
    final done = Completer<AdResult>();
    void finish({String? failure}) {
      if (done.isCompleted) return;
      final shown = showed || impression;
      if (failure != null && !shown) {
        done.complete(result('failed', reason: failure));
      } else {
        done.complete(result(rewardBased && !rewardEarned ? 'dismissed' : 'completed', impression: shown, reward: rewardBased && rewardEarned));
      }
    }

    final listener = FullScreenAdListener(
      onShowed: () => showed = true,
      onImpression: () => impression = true,
      onReward: () {
        rewardEarned = true;
        if (dismissed) finish();
      },
      onDismissed: () {
        dismissed = true;
        // Some SDK versions deliver the reward after the dismissal.
        if (rewardBased && !rewardEarned) {
          Timer(rewardGrace, finish);
        } else {
          finish();
        }
      },
      onFailedToShow: (message) => finish(failure: message),
    );
    final guard = Timer(maxShow, () => finish(failure: 'AdMob did not report the end of the ad'));
    try {
      await loaded.ad.show(listener);
    } catch (e) {
      if (!showed) finish(failure: '$e');
    }
    try {
      return await done.future;
    } finally {
      guard.cancel();
    }
  }

  @override
  Future<void> destroy() async {
    final ads = _loaded.values.toList();
    _loaded.clear();
    _loading.clear();
    for (final l in ads) {
      await l.ad.dispose();
    }
  }
}

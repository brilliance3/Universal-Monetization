// AdMobBackend on the google_mobile_ads plugin. The only file in this package that calls the SDK.
import 'dart:async';

import 'package:google_mobile_ads/google_mobile_ads.dart' as gma;

import 'backend.dart';

/// No-fill error codes: Android `AdRequest.ERROR_CODE_NO_FILL` = 3, iOS `GADErrorNoFill` = 1.
/// The message is checked too, because mediation adapters report their own codes.
bool isNoFill(String platform, int code, String message) {
  if (platform == 'android' && code == 3) return true;
  if (platform == 'ios' && code == 1) return true;
  return RegExp(r'no.?fill|no ad to show|no ad config', caseSensitive: false).hasMatch(message);
}

class GoogleMobileAdsBackend implements AdMobBackend {
  /// `android` or `ios` (for example `defaultTargetPlatform.name`).
  final String platform;
  GoogleMobileAdsBackend({required this.platform});

  @override
  Future<void> initialize({required bool childDirected, required bool underAgeOfConsent, required List<String> testDeviceIds}) async {
    await gma.MobileAds.instance.updateRequestConfiguration(gma.RequestConfiguration(
      ageRestrictedTreatment: childDirected ? gma.AgeRestrictedTreatment.child : gma.AgeRestrictedTreatment.unspecified,
      // The GDPR under-age-of-consent tag has no exact AgeRestrictedTreatment equivalent ("teen" is a
      // different signal), so it stays on the deprecated field, which the native SDKs still honour.
      // ignore: deprecated_member_use
      tagForUnderAgeOfConsent: underAgeOfConsent ? gma.TagForUnderAgeOfConsent.yes : null,
      testDeviceIds: testDeviceIds,
    ));
    await gma.MobileAds.instance.initialize();
  }

  @override
  Future<LoadedFullScreenAd> load({required String format, required String adUnitId, required bool nonPersonalized}) {
    final completer = Completer<LoadedFullScreenAd>();
    final request = gma.AdRequest(nonPersonalizedAds: nonPersonalized);
    void failed(gma.LoadAdError e) {
      if (!completer.isCompleted) {
        completer.completeError(AdMobLoadError(e.code, e.message, noFill: isNoFill(platform, e.code, e.message)));
      }
    }

    switch (format) {
      case 'rewarded':
        gma.RewardedAd.load(
          adUnitId: adUnitId,
          request: request,
          rewardedAdLoadCallback: gma.RewardedAdLoadCallback(onAdLoaded: (ad) => completer.complete(_RewardedAd(ad)), onAdFailedToLoad: failed),
        );
      case 'interstitial':
        gma.InterstitialAd.load(
          adUnitId: adUnitId,
          request: request,
          adLoadCallback: gma.InterstitialAdLoadCallback(onAdLoaded: (ad) => completer.complete(_InterstitialAd(ad)), onAdFailedToLoad: failed),
        );
      default:
        completer.completeError(UnsupportedError('format $format is not supported'));
    }
    return completer.future;
  }

  @override
  Future<void> updateConsentInfo({required bool underAgeOfConsent, int? debugGeography, List<String> testDeviceIds = const []}) {
    final completer = Completer<void>();
    final geography = switch (debugGeography) {
      1 => gma.DebugGeography.debugGeographyEea,
      2 => gma.DebugGeography.debugGeographyOther,
      3 => gma.DebugGeography.debugGeographyRegulatedUsState,
      _ => null,
    };
    gma.ConsentInformation.instance.requestConsentInfoUpdate(
      gma.ConsentRequestParameters(
        tagForUnderAgeOfConsent: underAgeOfConsent,
        consentDebugSettings: geography == null && testDeviceIds.isEmpty
            ? null
            : gma.ConsentDebugSettings(debugGeography: geography, testIdentifiers: testDeviceIds),
      ),
      completer.complete,
      (gma.FormError e) => completer.completeError(StateError('UMP update failed (${e.errorCode}): ${e.message}')),
    );
    return completer.future;
  }

  @override
  Future<UmpInfo> readConsentInfo() async {
    final info = gma.ConsentInformation.instance;
    final status = await info.getConsentStatus();
    final privacy = await info.getPrivacyOptionsRequirementStatus();
    return UmpInfo(
      consentStatus: switch (status) {
        gma.ConsentStatus.obtained => 'obtained',
        gma.ConsentStatus.required => 'required',
        gma.ConsentStatus.notRequired => 'not_required',
        _ => 'unknown',
      },
      canRequestAds: await info.canRequestAds(),
      formAvailable: await info.isConsentFormAvailable(),
      privacyOptions: switch (privacy) {
        gma.PrivacyOptionsRequirementStatus.required => 'required',
        gma.PrivacyOptionsRequirementStatus.notRequired => 'not_required',
        _ => 'unknown',
      },
    );
  }

  @override
  Future<void> showConsentFormIfRequired() => _form(gma.ConsentForm.loadAndShowConsentFormIfRequired);

  @override
  Future<void> showPrivacyOptionsForm() => _form(gma.ConsentForm.showPrivacyOptionsForm);

  Future<void> _form(Future<void> Function(gma.OnConsentFormDismissedListener) show) async {
    gma.FormError? error;
    await show((e) => error = e);
    final e = error;
    if (e != null) throw StateError('UMP form failed (${e.errorCode}): ${e.message}');
  }
}

gma.FullScreenContentCallback<T> _callback<T extends gma.Ad>(FullScreenAdListener l) => gma.FullScreenContentCallback<T>(
      onAdShowedFullScreenContent: (_) => l.onShowed(),
      onAdImpression: (_) => l.onImpression(),
      onAdDismissedFullScreenContent: (ad) {
        l.onDismissed();
        ad.dispose();
      },
      onAdFailedToShowFullScreenContent: (ad, e) {
        l.onFailedToShow(e.message);
        ad.dispose();
      },
    );

class _RewardedAd implements LoadedFullScreenAd {
  final gma.RewardedAd ad;
  _RewardedAd(this.ad);
  @override
  Future<void> show(FullScreenAdListener listener) {
    ad.fullScreenContentCallback = _callback<gma.RewardedAd>(listener);
    return ad.show(onUserEarnedReward: (_, __) => listener.onReward());
  }

  @override
  Future<void> dispose() => ad.dispose().catchError((Object _) {});
}

class _InterstitialAd implements LoadedFullScreenAd {
  final gma.InterstitialAd ad;
  _InterstitialAd(this.ad);
  @override
  Future<void> show(FullScreenAdListener listener) {
    ad.fullScreenContentCallback = _callback<gma.InterstitialAd>(listener);
    return ad.show();
  }

  @override
  Future<void> dispose() => ad.dispose().catchError((Object _) {});
}

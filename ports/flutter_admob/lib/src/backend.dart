// The narrow surface of the Google Mobile Ads SDK that the provider and consent adapter use.
//
// `GoogleMobileAdsBackend` implements it with the google_mobile_ads plugin; tests use a fake. Keeping
// the SDK behind this interface lets the provider's rules (test units, non-personalised requests,
// reward settlement, timeouts) be tested without a device.

/// Events of one full-screen ad, in the order the SDK reports them.
class FullScreenAdListener {
  final void Function() onShowed;
  final void Function() onImpression;
  final void Function() onReward;
  final void Function() onDismissed;
  final void Function(String message) onFailedToShow;
  const FullScreenAdListener({
    required this.onShowed,
    required this.onImpression,
    required this.onReward,
    required this.onDismissed,
    required this.onFailedToShow,
  });
}

/// A loaded, not yet shown full-screen ad. Single use.
abstract class LoadedFullScreenAd {
  /// Shows the ad; outcomes arrive through [listener]. May throw if the SDK refuses at once.
  Future<void> show(FullScreenAdListener listener);

  /// Releases the ad. Never throws.
  Future<void> dispose();
}

/// A load that the SDK declined. [noFill] means no ad was available (not a provider fault).
class AdMobLoadError implements Exception {
  final int code;
  final String message;
  final bool noFill;
  const AdMobLoadError(this.code, this.message, {required this.noFill});
  @override
  String toString() => 'AdMobLoadError($code${noFill ? ', no fill' : ''}): $message';
}

/// UMP state after an update. [consentStatus]: obtained | required | not_required | unknown;
/// [privacyOptions]: required | not_required | unknown.
class UmpInfo {
  final String consentStatus;
  final bool canRequestAds;
  final bool formAvailable;
  final String privacyOptions;
  const UmpInfo({required this.consentStatus, required this.canRequestAds, required this.formAvailable, required this.privacyOptions});
}

abstract class AdMobBackend {
  /// Sets the request configuration (child-directed and under-age tags, test devices), then
  /// initialises the SDK.
  Future<void> initialize({required bool childDirected, required bool underAgeOfConsent, required List<String> testDeviceIds});

  /// Loads a `rewarded` or `interstitial` ad. Throws [AdMobLoadError] when the SDK declines.
  Future<LoadedFullScreenAd> load({required String format, required String adUnitId, required bool nonPersonalized});

  /// Asks UMP for the user's consent requirements (network). [debugGeography]: 1 = EEA,
  /// 2 = other, 3 = regulated US state; honoured only for [testDeviceIds].
  Future<void> updateConsentInfo({required bool underAgeOfConsent, int? debugGeography, List<String> testDeviceIds = const []});

  /// Reads the stored UMP state.
  Future<UmpInfo> readConsentInfo();

  /// Shows the UMP form when the user still has to decide. Errors are thrown.
  Future<void> showConsentFormIfRequired();

  /// Shows the UMP privacy options form (change or withdraw consent). Errors are thrown.
  Future<void> showPrivacyOptionsForm();
}

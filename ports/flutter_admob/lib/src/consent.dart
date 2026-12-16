import 'package:brilliance_monetization_policy/policy.dart';
import 'package:brilliance_monetization_policy/session.dart';

import 'backend.dart';

/// App Tracking Transparency, supplied by the app (for example with the app_tracking_transparency
/// plugin): google_mobile_ads does not wrap it. Status: authorized | denied | restricted | not_determined.
class TrackingAuthorization {
  final Future<String> Function() status;
  final Future<void> Function() request;
  const TrackingAuthorization({required this.status, required this.request});
}

/// Consent adapter backed by Google's User Messaging Platform (in google_mobile_ads) and, on iOS, App
/// Tracking Transparency. UMP decides whether a form is needed for the user's region; the SDK then
/// applies the stored TCF/GPP signals itself. ATT is reported separately and never treated as ad
/// consent. Errors are thrown: the session treats them, and a timeout, as "unknown" consent.
class UmpConsentAdapter implements ConsentAdapter {
  final AdMobBackend backend;

  /// `android` or `ios`. Elsewhere consent is reported as unknown (no third-party ads where required).
  final String platform;

  /// Show the UMP form automatically when consent is required.
  final bool showFormIfRequired;

  /// iOS only: asked after the consent step when ads may be requested and ATT is not answered yet.
  final TrackingAuthorization? tracking;

  /// Development only: 1 = EEA, 2 = other, 3 = regulated US state; only for [testDeviceIds].
  final int? debugGeography;
  final List<String> testDeviceIds;

  UmpConsentAdapter({
    required this.backend,
    required this.platform,
    this.showFormIfRequired = true,
    this.tracking,
    this.debugGeography,
    this.testDeviceIds = const [],
  });

  bool _underAge = false;
  bool _privacyOptionsRequired = false;

  bool get _native => platform == 'android' || platform == 'ios';

  /// Whether the app must offer a privacy settings entry (call [showPrivacyOptions] from it).
  bool get privacyOptionsRequired => _privacyOptionsRequired;

  Future<String> _attStatus() async {
    if (platform != 'ios') return 'not_applicable';
    final t = tracking;
    if (t == null) return 'not_determined';
    const known = {'authorized', 'denied', 'restricted', 'not_determined'};
    final s = await t.status();
    return known.contains(s) ? s : 'not_determined';
  }

  Future<ConsentState> _state() async {
    final info = await backend.readConsentInfo();
    _privacyOptionsRequired = info.privacyOptions == 'required';
    return ConsentState(
      status: info.consentStatus,
      canRequestAds: info.canRequestAds,
      // UMP's canRequestAds already reflects the user's choice; the SDK applies the stored TCF
      // purposes (for example limited ads) on top of it.
      personalizedAdsAllowed: info.canRequestAds,
      attStatus: await _attStatus(),
    );
  }

  Future<void> _update() => backend.updateConsentInfo(underAgeOfConsent: _underAge, debugGeography: debugGeography, testDeviceIds: testDeviceIds);

  @override
  Future<ConsentState> gather({required bool underAgeOfConsent}) async {
    if (!_native) return const ConsentState(status: 'unknown', canRequestAds: false, personalizedAdsAllowed: false, attStatus: 'not_applicable');
    _underAge = underAgeOfConsent;
    await _update();
    var info = await backend.readConsentInfo();
    if (info.consentStatus == 'required' && info.formAvailable && showFormIfRequired) {
      await backend.showConsentFormIfRequired();
      info = await backend.readConsentInfo();
    }
    final t = tracking;
    if (platform == 'ios' && t != null && info.canRequestAds && !_underAge && await _attStatus() == 'not_determined') {
      await t.request();
    }
    return _state();
  }

  /// Opens the UMP privacy options form and returns the new state: pass it to
  /// `monetization.setConsent(...)` so a withdrawal stops ads at once.
  Future<ConsentState> showPrivacyOptions() async {
    if (!_native) return _state();
    await backend.showPrivacyOptionsForm();
    await _update();
    return _state();
  }
}

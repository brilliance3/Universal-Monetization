/// Dart port of the Universal Monetization policy engine.
///
/// The TypeScript package `@brilliance/monetization-policy-engine` is the reference. This
/// port must return the same decision (code, step, request options) for every vector in
/// `schemas/conformance/policy-vectors.json`; `dart run bin/conformance.dart` checks that.
/// Like the reference it performs no I/O, reads no clock and holds no state.
library;

/// The app states the SDK knows (spec §6). Anything else is treated as `unknown`.
const appContexts = <String>{
  'app_start',
  'home',
  'idle',
  'gameplay',
  'game_paused',
  'game_completed',
  'game_failed',
  'level_completed',
  'multiplayer_active',
  'multiplayer_completed',
  'screen_mirroring',
  'content_browsing',
  'content_completed',
  'editor_active',
  'learning_active',
  'learning_completed',
  'ai_processing',
  'payment_active',
  'authentication',
  'background',
  'unknown',
};

/// Ad format → key used in `formats` and `placements`.
const formatToKey = <String, String>{
  'rewarded': 'rewarded',
  'interstitial': 'interstitial',
  'banner': 'banner',
  'native': 'native',
  'app_open': 'appOpen',
  'rewarded_interstitial': 'rewardedInterstitial',
  'house_ad': 'houseAd',
};

const userInitiatedFormats = <String>{'rewarded'};
const firstPartyFormats = <String>{'house_ad'};

// ---- Safety floor (compiled in; no config can relax it) ----

/// Contexts where no ad of any format may ever be shown.
const hardBlockedContexts = <String>{
  'gameplay',
  'multiplayer_active',
  'screen_mirroring',
  'payment_active',
  'authentication',
  'background',
};

/// Additional contexts where forced (non-user-initiated) formats are never shown.
const hardBlockedContextsForForced = <String>{
  ...hardBlockedContexts,
  'game_paused',
  'unknown',
  'app_start',
};

bool isHardBlocked(String context, String format, bool userInitiated) {
  if (hardBlockedContexts.contains(context)) return true;
  if (userInitiated) return false;
  if (format == 'app_open' && context == 'app_start') return false;
  return hardBlockedContextsForForced.contains(context);
}

String normalizeContext(String value) => appContexts.contains(value) ? value : 'unknown';

// ---- Input model (plain data; field names follow the JSON schemas) ----

class PrivacyConfig {
  final String audience; // general | mixed | child_directed
  final String unknownAgeMode; // restricted | ...
  final bool personalizedAdsDefault;
  final bool consentRequired;
  final bool allowHouseAdsForChildren;
  const PrivacyConfig({
    required this.audience,
    required this.unknownAgeMode,
    required this.personalizedAdsDefault,
    required this.consentRequired,
    required this.allowHouseAdsForChildren,
  });
  factory PrivacyConfig.fromJson(Map<String, Object?> j) => PrivacyConfig(
        audience: j['audience'] as String,
        unknownAgeMode: j['unknownAgeMode'] as String,
        personalizedAdsDefault: j['personalizedAdsDefault'] as bool,
        consentRequired: j['consentRequired'] as bool,
        allowHouseAdsForChildren: j['allowHouseAdsForChildren'] as bool,
      );
}

/// The resolved (validated) monetization config. Only the fields the policy reads.
class PolicyConfig {
  final bool enabled;
  final String mode; // disabled | rewarded_only | minimal | ...
  final Map<String, bool> formats;
  final Map<String, List<String>> placements;
  final List<String> blockedContexts;
  final PrivacyConfig privacy;
  final bool keepRewardedForPremium;
  final bool hideHouseAdsForPremium;
  const PolicyConfig({
    required this.enabled,
    required this.mode,
    required this.formats,
    required this.placements,
    required this.blockedContexts,
    required this.privacy,
    required this.keepRewardedForPremium,
    required this.hideHouseAdsForPremium,
  });
  factory PolicyConfig.fromJson(Map<String, Object?> j) {
    final ent = j['entitlements'] as Map<String, Object?>;
    return PolicyConfig(
      enabled: j['enabled'] as bool,
      mode: j['mode'] as String,
      formats: (j['formats'] as Map<String, Object?>).map((k, v) => MapEntry(k, v as bool)),
      placements: (j['placements'] as Map<String, Object?>).map((k, v) => MapEntry(k, (v as List<Object?>).cast<String>())),
      blockedContexts: (j['blockedContexts'] as List<Object?>).cast<String>(),
      privacy: PrivacyConfig.fromJson(j['privacy'] as Map<String, Object?>),
      keepRewardedForPremium: ent['keepRewardedForPremium'] as bool,
      hideHouseAdsForPremium: ent['hideHouseAdsForPremium'] as bool,
    );
  }
}

class ConsentState {
  final String status;
  final bool canRequestAds;
  final bool personalizedAdsAllowed;
  final String? attStatus;
  const ConsentState({required this.status, required this.canRequestAds, required this.personalizedAdsAllowed, this.attStatus});
  factory ConsentState.fromJson(Map<String, Object?> j) => ConsentState(
        status: j['status'] as String,
        canRequestAds: j['canRequestAds'] as bool,
        personalizedAdsAllowed: j['personalizedAdsAllowed'] as bool,
        attStatus: j['attStatus'] as String?,
      );
}

/// Result of the new-user or frequency check, computed by the caller.
class LimitCheck {
  final bool ok;
  final String? code;
  final String? reason;
  final int? retryAfterMs;
  const LimitCheck({required this.ok, this.code, this.reason, this.retryAfterMs});
  factory LimitCheck.fromJson(Map<String, Object?> j) => LimitCheck(
        ok: j['ok'] as bool,
        code: j['code'] as String?,
        reason: j['reason'] as String?,
        retryAfterMs: (j['retryAfterMs'] as num?)?.toInt(),
      );
}

class ProviderState {
  final bool available;
  final bool suspended;
  final bool supports;

  /// `null` = readiness not checked.
  final bool? ready;
  const ProviderState({required this.available, required this.suspended, required this.supports, this.ready});
  factory ProviderState.fromJson(Map<String, Object?> j) => ProviderState(
        available: j['available'] as bool,
        suspended: j['suspended'] as bool,
        supports: j['supports'] as bool,
        ready: j['ready'] as bool?,
      );
}

class PolicyInput {
  final String format;
  final String context;
  final PolicyConfig config;
  final bool killSwitch;
  final bool runtimeEnabled;
  final ConsentState consent;
  final String age; // adult | child | under_age_of_consent | unknown
  final bool adsRemoved;
  final LimitCheck newUser;
  final LimitCheck frequency;
  final bool adShowing;
  final bool online;

  /// Omit to run steps 1–6 only.
  final ProviderState? provider;
  final bool testMode;
  const PolicyInput({
    required this.format,
    required this.context,
    required this.config,
    required this.killSwitch,
    required this.runtimeEnabled,
    required this.consent,
    required this.age,
    required this.adsRemoved,
    required this.newUser,
    required this.frequency,
    required this.adShowing,
    required this.online,
    required this.testMode,
    this.provider,
  });
  factory PolicyInput.fromJson(Map<String, Object?> j, PolicyConfig config) => PolicyInput(
        format: j['format'] as String,
        context: j['context'] as String,
        config: config,
        killSwitch: j['killSwitch'] as bool,
        runtimeEnabled: j['runtimeEnabled'] as bool,
        consent: ConsentState.fromJson(j['consent'] as Map<String, Object?>),
        age: j['age'] as String,
        adsRemoved: (j['entitlements'] as Map<String, Object?>)['adsRemoved'] as bool,
        newUser: LimitCheck.fromJson(j['newUser'] as Map<String, Object?>),
        frequency: LimitCheck.fromJson(j['frequency'] as Map<String, Object?>),
        adShowing: j['adShowing'] as bool,
        online: j['online'] as bool,
        testMode: j['testMode'] as bool,
        provider: j['provider'] == null ? null : ProviderState.fromJson(j['provider'] as Map<String, Object?>),
      );
}

// ---- Output ----

class AdRequestOptions {
  final bool personalized;
  final bool childDirectedTreatment;
  final bool underAgeOfConsent;
  final bool testMode;
  const AdRequestOptions(
      {required this.personalized, required this.childDirectedTreatment, required this.underAgeOfConsent, required this.testMode});
  Map<String, Object?> toJson() => {
        'personalized': personalized,
        'childDirectedTreatment': childDirectedTreatment,
        'underAgeOfConsent': underAgeOfConsent,
        'testMode': testMode,
      };
}

class PolicyDecision {
  final bool allowed;
  final String code;

  /// enabled | privacy | entitlement | context | new_user | frequency | provider; null when allowed.
  final String? step;
  final String format;
  final String context;
  final String reason;
  final int? retryAfterMs;
  final AdRequestOptions? requestOptions;
  const PolicyDecision({
    required this.allowed,
    required this.code,
    required this.step,
    required this.format,
    required this.context,
    required this.reason,
    this.retryAfterMs,
    this.requestOptions,
  });

  /// Same shape as the TypeScript decision (absent optional fields are omitted).
  Map<String, Object?> toJson() => {
        'allowed': allowed,
        'code': code,
        'step': step,
        'format': format,
        'context': context,
        'reason': reason,
        if (retryAfterMs != null) 'retryAfterMs': retryAfterMs,
        if (requestOptions != null) 'requestOptions': requestOptions!.toJson(),
      };
}

// ---- Engine ----

bool isUserInitiated(String format) => userInitiatedFormats.contains(format);
bool isThirdParty(String format) => !firstPartyFormats.contains(format);
bool isChild(PolicyInput input) => input.config.privacy.audience == 'child_directed' || input.age == 'child';

PolicyDecision _block(PolicyInput input, String step, String code, String reason, [int? retryAfterMs]) => PolicyDecision(
      allowed: false,
      code: code,
      step: step,
      format: input.format,
      context: normalizeContext(input.context),
      reason: reason,
      retryAfterMs: retryAfterMs != null && retryAfterMs > 0 ? retryAfterMs : null,
    );

String _contextCode(String context) {
  if (context == 'gameplay' || context == 'game_paused') return 'ACTIVE_GAMEPLAY';
  if (context == 'multiplayer_active') return 'MULTIPLAYER_ACTIVE';
  return 'UNSAFE_CONTEXT';
}

/// Privacy parameters attached to every allowed request.
AdRequestOptions buildRequestOptions(PolicyInput input) {
  final privacy = input.config.privacy;
  final ageRestricted =
      input.age == 'child' || input.age == 'under_age_of_consent' || (input.age == 'unknown' && privacy.unknownAgeMode == 'restricted');
  final attBlocks = input.consent.attStatus == 'denied' || input.consent.attStatus == 'restricted';
  return AdRequestOptions(
    personalized: privacy.personalizedAdsDefault && input.consent.personalizedAdsAllowed && !ageRestricted && !attBlocks,
    childDirectedTreatment:
        privacy.audience == 'child_directed' || input.age == 'child' || (privacy.audience == 'mixed' && input.age == 'unknown'),
    underAgeOfConsent: input.age == 'under_age_of_consent',
    testMode: input.testMode,
  );
}

/// Steps 1–6. Returns a block decision, or null when every pre-check passes.
PolicyDecision? evaluatePrechecks(PolicyInput input) {
  final config = input.config;
  final format = input.format;
  final context = normalizeContext(input.context);
  final key = formatToKey[format];
  final userInitiated = isUserInitiated(format);
  final thirdParty = isThirdParty(format);

  // 1. Global enablement
  if (input.killSwitch) return _block(input, 'enabled', 'ADS_DISABLED', 'kill switch active');
  if (!config.enabled) return _block(input, 'enabled', 'ADS_DISABLED', 'monetization disabled in config');
  if (!input.runtimeEnabled) return _block(input, 'enabled', 'ADS_DISABLED', 'monetization disabled by app');
  if (config.mode == 'disabled') return _block(input, 'enabled', 'ADS_DISABLED', 'mode is "disabled"');
  if (config.mode == 'rewarded_only' && format != 'rewarded' && format != 'house_ad') {
    return _block(input, 'enabled', 'ADS_DISABLED', 'mode is "rewarded_only"');
  }
  if (key == null || config.formats[key] != true) return _block(input, 'enabled', 'ADS_DISABLED', 'format "$format" disabled');

  // 2. Privacy & age
  if (isChild(input)) {
    if (thirdParty) return _block(input, 'privacy', 'CHILD_PROTECTION', 'third-party ads are never shown to children');
    if (!config.privacy.allowHouseAdsForChildren) return _block(input, 'privacy', 'CHILD_PROTECTION', 'house ads disabled for children');
  }
  if (thirdParty && config.privacy.consentRequired && !input.consent.canRequestAds) {
    return _block(input, 'privacy', 'CONSENT_REQUIRED', 'consent status "${input.consent.status}" does not permit ad requests');
  }

  // 3. Purchases
  if (input.adsRemoved) {
    if (format == 'rewarded') {
      if (!config.keepRewardedForPremium) return _block(input, 'entitlement', 'PREMIUM_USER', 'rewarded ads hidden for premium users');
    } else if (format == 'house_ad') {
      if (config.hideHouseAdsForPremium) return _block(input, 'entitlement', 'PREMIUM_USER', 'house ads hidden for premium users');
    } else {
      return _block(input, 'entitlement', 'PREMIUM_USER', 'user purchased ad removal');
    }
  }

  // 4. Context & placement
  if (isHardBlocked(context, format, userInitiated)) {
    return _block(
        input, 'context', _contextCode(context), '"$context" is never an ad-safe context for ${userInitiated ? 'any' : 'forced'} ads');
  }
  if (config.blockedContexts.contains(context)) {
    return _block(input, 'context', _contextCode(context), '"$context" is a blocked context');
  }
  if (!(config.placements[key] ?? const <String>[]).contains(context)) {
    return _block(input, 'context', 'UNSAFE_CONTEXT', '"$context" is not a configured placement for $format');
  }

  // 5. New-user protection (forced third-party formats only)
  if (!userInitiated && thirdParty && !input.newUser.ok) {
    return _block(input, 'new_user', 'NEW_USER_PROTECTION', input.newUser.reason ?? 'new user protection');
  }

  // 6. Concurrency & frequency
  if (input.adShowing) return _block(input, 'frequency', 'AD_ALREADY_SHOWING', 'another ad is being shown');
  if (!input.frequency.ok) {
    return _block(input, 'frequency', input.frequency.code ?? 'COOLDOWN_ACTIVE', input.frequency.reason ?? 'frequency limit',
        input.frequency.retryAfterMs);
  }
  return null;
}

/// Step 7.
PolicyDecision? evaluateProvider(PolicyInput input, ProviderState provider) {
  if (!input.online && isThirdParty(input.format)) return _block(input, 'provider', 'OFFLINE', 'device is offline');
  if (!provider.available) return _block(input, 'provider', 'PROVIDER_NOT_READY', 'no initialised provider for this format');
  if (provider.suspended) return _block(input, 'provider', 'PROVIDER_NOT_READY', 'provider suspended after repeated failures');
  if (!provider.supports) return _block(input, 'provider', 'UNSUPPORTED_FORMAT', 'provider does not support ${input.format}');
  if (provider.ready == false) return _block(input, 'provider', 'PROVIDER_NOT_READY', 'ad not loaded');
  return null;
}

/// Decide whether an ad may be shown. Checks run in the fixed order of spec §5.1; the first
/// failing check determines the returned code.
PolicyDecision evaluatePolicy(PolicyInput input) {
  final pre = evaluatePrechecks(input);
  if (pre != null) return pre;
  final provider = input.provider;
  if (provider != null) {
    final p = evaluateProvider(input, provider);
    if (p != null) return p;
  }
  return PolicyDecision(
    allowed: true,
    code: 'ALLOWED',
    step: null,
    format: input.format,
    context: normalizeContext(input.context),
    reason: 'all policy checks passed',
    requestOptions: buildRequestOptions(input),
  );
}

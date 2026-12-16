// Dart port of the Universal Monetization core ad flow ("session").
//
// The TypeScript package @brilliance/monetization (core) is the reference. This port must give the
// same answer for every observing step in schemas/conformance/session-vectors.json (bin/conformance.dart
// checks that). It covers initialisation, the policy check, provider lifecycle (lazy start, readiness,
// circuit breaker), preloading, showing, impression counting and reward settlement. Not ported: remote config,
// config validation and merging (pass a full config such as presets/*.json), banners, house ads,
// server-side reward verification, persisted entitlements and reward ledgers.
import 'dart:async';

import 'frequency.dart';
import 'policy.dart';

// ---- Provider contract (mirrors MonetizationProvider) ----

class ProviderConfig {
  final String appId;
  final bool testMode;
  final AdRequestOptions requestOptions;
  const ProviderConfig({required this.appId, required this.testMode, required this.requestOptions});
}

class AdRequest {
  final String placementId;
  final String format;
  final String requestId;
  final AdRequestOptions? options;
  const AdRequest({required this.placementId, required this.format, required this.requestId, this.options});
}

/// completed | dismissed | failed | no_fill | unsupported
class AdResult {
  final String requestId;
  final String status;
  final bool impressionRecorded;
  final bool rewardEarned;
  final String? reason;
  const AdResult({required this.requestId, required this.status, required this.impressionRecorded, this.rewardEarned = false, this.reason});
}

/// An ad network adapter. Calls may throw or hang; the session times them out and carries on.
abstract class MonetizationProvider {
  String get id;
  Future<void> initialize(ProviderConfig config);
  bool supports(String format);
  Future<bool> isReady(String format);
  Future<void> preload(AdRequest request);
  Future<AdResult> show(AdRequest request);
  Future<void> destroy();
}

/// Gathers consent (e.g. Google UMP through a Flutter plugin). Errors and timeouts mean "unknown".
abstract class ConsentAdapter {
  Future<ConsentState> gather({required bool underAgeOfConsent});
}

class Timeouts {
  final Duration providerCall;
  final Duration show;
  final Duration consent;
  const Timeouts({this.providerCall = const Duration(seconds: 10), this.show = const Duration(seconds: 120), this.consent = const Duration(seconds: 10)});
}

// ---- Results ----

class ShowResult {
  final String? requestId;

  /// completed | dismissed | failed | no_fill | unsupported | blocked
  final String status;
  final PolicyDecision decision;
  final AdResult? result;
  const ShowResult({required this.requestId, required this.status, required this.decision, this.result});
}

class RewardSpec {
  final String type;
  final num amount;
  final bool affectsCompetitiveOutcome;
  const RewardSpec({required this.type, required this.amount, this.affectsCompetitiveOutcome = false});
}

class RewardedShowResult extends ShowResult {
  final String? transactionId;

  /// granted | not_earned | not_started
  final String rewardOutcome;
  final bool rewardGranted;
  const RewardedShowResult({
    required super.requestId,
    required super.status,
    required super.decision,
    super.result,
    required this.transactionId,
    required this.rewardOutcome,
    required this.rewardGranted,
  });
}

class InitializeResult {
  final bool adsActive;

  /// not_initialized | deferred | initializing | ready | failed
  final String providerStatus;
  const InitializeResult({required this.adsActive, required this.providerStatus});
}

/// The effective configuration: what the policy reads plus the frequency settings.
class SessionConfig {
  final PolicyConfig policy;
  final FrequencyConfig frequency;
  const SessionConfig({required this.policy, required this.frequency});

  /// From a full, valid MonetizationConfig JSON object (e.g. presets/casual-game.json).
  factory SessionConfig.fromJson(Map<String, Object?> j) =>
      SessionConfig(policy: PolicyConfig.fromJson(j), frequency: FrequencyConfig.fromJson(j['frequency'] as Map<String, Object?>));
}

const Set<String> _persistentFormats = {'banner'};

// ---- Context tracking (port of ContextTracker: foreground time, at most 60 s per observation) ----

class _ContextTracker {
  final int Function() clock;
  String context = 'app_start';
  int _lastTickAt;
  int _foregroundMs = 0;
  _ContextTracker(this.clock) : _lastTickAt = clock();

  void _tick() {
    final now = clock();
    final delta = now - _lastTickAt;
    _lastTickAt = now;
    if (context == 'background' || delta <= 0) return;
    _foregroundMs += delta < 60000 ? delta : 60000;
  }

  int drainForegroundMs() {
    _tick();
    final ms = _foregroundMs;
    _foregroundMs = 0;
    return ms;
  }

  void set(String next) {
    _tick();
    context = normalizeContext(next);
  }
}

// ---- Provider slot (port of ProviderRegistry for one provider) ----

class _Slot {
  final MonetizationProvider provider;
  String status = 'not_initialized';
  int consecutiveFailures = 0;
  int suspendedUntil = 0;
  Future<bool>? init;
  _Slot(this.provider);
}

const _unknownConsent = ConsentState(status: 'unknown', canRequestAds: false, personalizedAdsAllowed: false);
const _notRequiredConsent = ConsentState(status: 'not_required', canRequestAds: true, personalizedAdsAllowed: false);

/// One SDK instance: decides, shows and counts ads for one app. Methods never throw.
class Monetization {
  final String appId;
  final SessionConfig config;
  final bool testMode;
  final bool killSwitch;
  final Timeouts timeouts;
  final int Function() _clock;
  final ConsentAdapter? _consentAdapter;
  final _Slot? _slot;
  final FrequencyController _frequency;
  final _ContextTracker _tracker;
  final int circuitBreakerThreshold;
  final int circuitBreakerCooldownMs;
  final String Function() _newId;

  ConsentState _consent;
  bool _consentExplicit;
  String _age;
  bool _online;
  bool _adsRemoved = false;
  bool _runtimeEnabled = true;
  bool _adShowing = false;
  bool _initialized = false;
  bool _disposed = false;
  Future<InitializeResult>? _initFuture;
  final Set<String> _settledTransactions = {};

  Monetization({
    required this.appId,
    required this.config,
    MonetizationProvider? provider,
    FrequencyStorage? storage,
    int Function()? clock,
    ConsentAdapter? consent,
    ConsentState? initialConsent,
    String age = 'unknown',
    bool online = true,
    this.testMode = true,
    this.killSwitch = false,
    this.timeouts = const Timeouts(),
    this.circuitBreakerThreshold = 3,
    this.circuitBreakerCooldownMs = 10 * 60 * 1000,
    String Function()? idGenerator,
  })  : _clock = clock ?? (() => DateTime.now().millisecondsSinceEpoch),
        _consentAdapter = consent,
        _slot = provider == null ? null : _Slot(provider),
        _frequency = FrequencyController(
          storage: storage ?? MemoryFrequencyStorage(),
          storageKey: 'um:$appId:freq',
          clock: clock ?? (() => DateTime.now().millisecondsSinceEpoch),
        ),
        _tracker = _ContextTracker(clock ?? (() => DateTime.now().millisecondsSinceEpoch)),
        _consent = initialConsent ?? _unknownConsent,
        _consentExplicit = initialConsent != null,
        _age = age,
        _online = online,
        _newId = idGenerator ?? _defaultIds();

  static String Function() _defaultIds() {
    var n = 0;
    final start = DateTime.now().microsecondsSinceEpoch.toRadixString(36);
    return () => '$start-${(++n).toRadixString(36)}';
  }

  // ---- Lifecycle ----

  /// Idempotent; never throws.
  Future<InitializeResult> initialize() => _initFuture ??= _doInitialize().catchError((Object _) => _initResult());

  Future<InitializeResult> _doInitialize() async {
    await _frequency.load();
    if (!_consentExplicit && _consentAdapter == null) {
      _consent = config.policy.privacy.consentRequired ? _unknownConsent : _notRequiredConsent;
    }
    final adapter = _consentAdapter;
    if (adapter != null) {
      try {
        _consent = await adapter.gather(underAgeOfConsent: _age == 'under_age_of_consent' || _age == 'child').timeout(timeouts.consent);
        _consentExplicit = true;
      } catch (_) {
        _consent = _unknownConsent;
      }
    }
    final slot = _slot;
    if (slot != null) {
      if (_shouldInitializeProvidersNow()) {
        await _init(slot);
      } else if (slot.status == 'not_initialized') {
        slot.status = 'deferred';
      }
    }
    _initialized = true;
    return _initResult();
  }

  InitializeResult _initResult() => InitializeResult(adsActive: _isAdsActive(), providerStatus: _slot?.status ?? 'not_initialized');

  bool _isAdsActive() {
    final c = config.policy;
    return c.enabled && _runtimeEnabled && !_disposed && !killSwitch && c.mode != 'disabled' && c.formats.values.any((v) => v);
  }

  bool _shouldInitializeProvidersNow() {
    if (!_isAdsActive()) return false;
    if (config.policy.privacy.audience == 'child_directed' || _age == 'child') return false;
    if (config.policy.privacy.consentRequired && !_consent.canRequestAds) return false;
    if (_adsRemoved) return false;
    return true;
  }

  /// Stops showing ads and releases the provider. Never throws.
  Future<void> dispose() async {
    if (_disposed) return;
    _disposed = true;
    final slot = _slot;
    if (slot != null) {
      try {
        await slot.provider.destroy().timeout(timeouts.providerCall);
      } catch (_) {
        // ignore
      }
    }
    _frequency.addUsageMs(_tracker.drainForegroundMs());
    await _frequency.flush();
  }

  // ---- State ----

  String get context => _tracker.context;
  ConsentState get consent => _consent;
  bool get adsRemoved => _adsRemoved;

  void setContext(String context) => _tracker.set(context);
  void setConsent(ConsentState state) {
    _consent = state;
    _consentExplicit = true;
  }

  void setAge(String age) => _age = age;
  void setOnline(bool online) => _online = online;
  void setAdsRemoved(bool value) => _adsRemoved = value;
  void setEnabled(bool enabled) => _runtimeEnabled = enabled;

  void recordSessionCompleted() {
    _creditUsage();
    _frequency.recordSessionCompleted();
  }

  void _creditUsage() => _frequency.addUsageMs(_tracker.drainForegroundMs());

  // ---- Policy ----

  PolicyInput _policyInput(String format, {ProviderState? provider, bool? adShowing}) {
    _creditUsage();
    return PolicyInput(
      format: format,
      context: _tracker.context,
      config: config.policy,
      killSwitch: killSwitch,
      runtimeEnabled: _runtimeEnabled && !_disposed,
      consent: _consent,
      age: _age,
      adsRemoved: _adsRemoved,
      newUser: _frequency.checkNewUser(config.frequency),
      frequency: _frequency.check(format, config.frequency),
      adShowing: adShowing ?? _adShowing,
      online: _online,
      testMode: testMode,
      provider: provider,
    );
  }

  PolicyInput _withProvider(PolicyInput i, ProviderState provider, {bool? adShowing}) => PolicyInput(
        format: i.format,
        context: i.context,
        config: i.config,
        killSwitch: i.killSwitch,
        runtimeEnabled: i.runtimeEnabled,
        consent: i.consent,
        age: i.age,
        adsRemoved: i.adsRemoved,
        newUser: i.newUser,
        frequency: i.frequency,
        adShowing: adShowing ?? i.adShowing,
        online: i.online,
        testMode: i.testMode,
        provider: provider,
      );

  /// Synchronous pre-check (no provider I/O): use it to decide whether to render a button.
  PolicyDecision check(String format) {
    final input = _policyInput(format);
    final pre = evaluatePrechecks(input);
    if (pre != null) return pre;
    if (!_initialized) {
      return evaluatePolicy(_withProvider(input, const ProviderState(available: false, suspended: false, supports: true, ready: null)));
    }
    return evaluatePolicy(_withProvider(input, _stateSync(format)));
  }

  /// Full decision including provider readiness. Never throws.
  Future<PolicyDecision> canShow(String format) async {
    if (!_initialized) await initialize();
    final input = _policyInput(format);
    final pre = evaluatePrechecks(input);
    if (pre != null) return pre;
    return evaluatePolicy(_withProvider(input, await _state(format)));
  }

  // ---- Provider lifecycle ----

  _Slot? _slotFor(String format) {
    final slot = _slot;
    if (slot == null || !slot.provider.supports(format) || _persistentFormats.contains(format)) return null;
    return slot;
  }

  bool _isSuspended(_Slot slot) => slot.suspendedUntil > _clock();

  ProviderConfig _providerConfig() {
    final input = PolicyInput(
      format: 'rewarded', context: _tracker.context, config: config.policy, killSwitch: killSwitch, runtimeEnabled: true,
      consent: _consent, age: _age, adsRemoved: _adsRemoved, newUser: const LimitCheck(ok: true), frequency: const LimitCheck(ok: true),
      adShowing: false, online: _online, testMode: testMode,
    );
    return ProviderConfig(appId: appId, testMode: testMode, requestOptions: buildRequestOptions(input));
  }

  Future<bool> _init(_Slot slot) {
    if (slot.status == 'ready') return Future.value(true);
    final pending = slot.init;
    if (pending != null) return pending;
    slot.status = 'initializing';
    final f = Future(() => slot.provider.initialize(_providerConfig())).timeout(timeouts.providerCall).then((_) {
      slot.status = 'ready';
      return true;
    }).catchError((Object _) {
      slot.status = 'failed';
      slot.init = null;
      return false;
    });
    slot.init = f;
    return f;
  }

  ProviderState _stateSync(String format) {
    final slot = _slotFor(format);
    if (slot == null) return ProviderState(available: _slot != null, suspended: false, supports: false, ready: null);
    return ProviderState(available: slot.status == 'ready' || slot.status == 'deferred', suspended: _isSuspended(slot), supports: true, ready: null);
  }

  Future<ProviderState> _state(String format) async {
    final slot = _slotFor(format);
    if (slot == null) return ProviderState(available: _slot != null, suspended: false, supports: false, ready: null);
    if (slot.status != 'ready') await _init(slot);
    if (slot.status != 'ready') return const ProviderState(available: false, suspended: false, supports: true, ready: null);
    if (_isSuspended(slot)) return const ProviderState(available: true, suspended: true, supports: true, ready: null);
    var ready = false;
    try {
      ready = await Future(() => slot.provider.isReady(format)).timeout(timeouts.providerCall);
    } catch (_) {
      _recordFailure(slot);
    }
    return ProviderState(available: true, suspended: false, supports: true, ready: ready);
  }

  void _recordFailure(_Slot slot) {
    slot.consecutiveFailures += 1;
    if (slot.consecutiveFailures >= circuitBreakerThreshold) {
      slot.suspendedUntil = _clock() + circuitBreakerCooldownMs;
      slot.consecutiveFailures = 0;
    }
  }

  Future<AdResult> _show(_Slot slot, AdRequest request) async {
    try {
      final result = await Future(() => slot.provider.show(request)).timeout(timeouts.show);
      if (result.status == 'failed') {
        _recordFailure(slot);
      } else if (result.status != 'unsupported') {
        slot.consecutiveFailures = 0;
      }
      return result;
    } catch (e) {
      _recordFailure(slot);
      return AdResult(requestId: request.requestId, status: 'failed', impressionRecorded: false, reason: '$e');
    }
  }

  // ---- Loading ads ahead ----

  /// Loads an ad ahead of showing it, so a forced format (interstitial) can be shown at once later.
  /// Loading is an ad request: the privacy, entitlement and context checks apply (frequency limits do
  /// not, they apply when showing). Returns whether the provider was asked to load. Never throws.
  Future<bool> preload(String format, {String? placement}) async {
    try {
      if (!_initialized) await initialize();
      final p = _policyInput(format, adShowing: false);
      final input = PolicyInput(
        format: p.format, context: p.context, config: p.config, killSwitch: p.killSwitch, runtimeEnabled: p.runtimeEnabled,
        consent: p.consent, age: p.age, adsRemoved: p.adsRemoved, newUser: const LimitCheck(ok: true), frequency: const LimitCheck(ok: true),
        adShowing: false, online: p.online, testMode: p.testMode,
      );
      // Never load ads that could not be shown (cost and privacy).
      if (evaluatePrechecks(input) != null || !_online) return false;
      final slot = _slotFor(format);
      if (slot == null || _isSuspended(slot) || !await _init(slot)) return false;
      final request = AdRequest(
        placementId: placement ?? '$format:${_tracker.context}',
        format: format,
        requestId: _newId(),
        options: buildRequestOptions(input),
      );
      try {
        await Future(() => slot.provider.preload(request)).timeout(timeouts.providerCall);
        return true;
      } catch (_) {
        _recordFailure(slot);
        return false;
      }
    } catch (_) {
      return false;
    }
  }

  // ---- Showing ads ----

  Future<ShowResult> showInterstitial({String? placement}) => show('interstitial', placement: placement);

  /// Shows a full-screen format. Banners are not ported. Never throws.
  Future<ShowResult> show(String format, {String? placement}) async {
    final r = await _runShow(format, placement, null, null);
    return ShowResult(requestId: r.requestId, status: r.status, decision: r.decision, result: r.result);
  }

  /// Shows a rewarded ad the user chose to watch; `onReward` runs at most once, only when earned.
  Future<RewardedShowResult> showRewarded(RewardSpec reward, {String? placement, FutureOr<void> Function(String transactionId)? onReward}) =>
      _runShow('rewarded', placement, reward, onReward);

  Future<RewardedShowResult> _runShow(String format, String? placement, RewardSpec? reward, FutureOr<void> Function(String)? onReward) async {
    RewardedShowResult blocked(PolicyDecision d) =>
        RewardedShowResult(requestId: null, status: 'blocked', decision: d, transactionId: null, rewardOutcome: 'not_started', rewardGranted: false);
    if (!_initialized) await initialize();

    final input = _policyInput(format);
    final pre = evaluatePrechecks(input);
    if (pre != null) return blocked(pre);
    _adShowing = true;
    try {
      final slot = _slotFor(format);
      final provider = await _state(format);
      final decision = evaluatePolicy(_withProvider(input, provider, adShowing: false));
      if (!decision.allowed || slot == null) return blocked(decision);

      String? txId;
      if (reward != null) {
        final problem = reward.affectsCompetitiveOutcome
            ? 'rewards that affect competitive outcomes are not allowed'
            : !(reward.amount > 0) || !reward.amount.isFinite
                ? 'reward amount must be a positive number'
                : reward.type.isEmpty
                    ? 'reward type is required'
                    : null;
        if (problem != null) {
          return blocked(PolicyDecision(allowed: false, code: 'UNSAFE_CONTEXT', step: 'context', format: format, context: decision.context, reason: problem));
        }
        txId = _newId();
      }

      final request = AdRequest(
        placementId: placement ?? '$format:${_tracker.context}',
        format: format,
        requestId: _newId(),
        options: decision.requestOptions,
      );
      final result = await _show(slot, request);
      if (result.impressionRecorded) _frequency.recordImpression(format);

      var outcome = 'not_started';
      var granted = false;
      if (txId != null) {
        if ((result.status == 'completed' || result.status == 'dismissed') && result.rewardEarned && _settledTransactions.add(txId)) {
          outcome = 'granted';
          granted = true;
          if (onReward != null) {
            try {
              await onReward(txId);
            } catch (_) {
              // the app's handler must not break the flow
            }
          }
        } else {
          outcome = 'not_earned';
        }
      }
      final finalDecision = result.status == 'no_fill'
          ? PolicyDecision(allowed: false, code: 'NO_FILL', step: 'provider', format: format, context: decision.context, reason: result.reason ?? 'no ad available')
          : decision;
      return RewardedShowResult(
        requestId: request.requestId,
        status: result.status,
        decision: finalDecision,
        result: result,
        transactionId: txId,
        rewardOutcome: outcome,
        rewardGranted: granted,
      );
    } catch (_) {
      return blocked(PolicyDecision(allowed: false, code: 'PROVIDER_NOT_READY', step: 'provider', format: format, context: _tracker.context, reason: 'internal error'));
    } finally {
      _adShowing = false;
    }
  }
}

// ---- Mock provider (deterministic, offline; for tests and development) ----

/// completed | dismissed | failed | no_fill | throw
class MockProvider implements MonetizationProvider {
  @override
  final String id;
  final Set<String>? formats;
  final bool failInitialize;
  final Map<String, List<String>> _queues = {};
  final Map<String, bool> _ready = {};
  String defaultOutcome;
  bool initialized = false;

  /// Calls in order: (method, format, config or request).
  final List<(String, String?, Object?)> calls = [];

  MockProvider({this.id = 'mock', this.formats, this.failInitialize = false, this.defaultOutcome = 'completed'});

  static const _rewardedFormats = {'rewarded', 'rewarded_interstitial'};

  void enqueue(String format, List<String> outcomes) => (_queues[format] ??= []).addAll(outcomes);
  void setReady(String format, bool ready) => _ready[format] = ready;

  @override
  bool supports(String format) => formats == null || formats!.contains(format);

  @override
  Future<void> initialize(ProviderConfig config) async {
    calls.add(('initialize', null, config));
    if (failInitialize) throw StateError('mock: initialize failed');
    initialized = true;
  }

  @override
  Future<bool> isReady(String format) async {
    calls.add(('isReady', format, null));
    return initialized && supports(format) && (_ready[format] ?? true);
  }

  @override
  Future<void> preload(AdRequest request) async {
    calls.add(('preload', request.format, request));
    if (supports(request.format)) _ready[request.format] = true;
  }

  @override
  Future<AdResult> show(AdRequest request) async {
    calls.add(('show', request.format, request));
    if (!supports(request.format)) {
      return AdResult(requestId: request.requestId, status: 'unsupported', impressionRecorded: false, reason: 'format not supported by mock');
    }
    final queue = _queues[request.format];
    final outcome = queue != null && queue.isNotEmpty ? queue.removeAt(0) : defaultOutcome;
    switch (outcome) {
      case 'completed':
        return AdResult(requestId: request.requestId, status: 'completed', impressionRecorded: true, rewardEarned: _rewardedFormats.contains(request.format));
      case 'dismissed':
        return AdResult(requestId: request.requestId, status: 'dismissed', impressionRecorded: true);
      case 'failed':
        return AdResult(requestId: request.requestId, status: 'failed', impressionRecorded: false, reason: 'mock: failed');
      case 'no_fill':
        return AdResult(requestId: request.requestId, status: 'no_fill', impressionRecorded: false, reason: 'mock: no fill');
      default:
        throw StateError('mock: SDK crashed');
    }
  }

  @override
  Future<void> destroy() async {
    calls.add(('destroy', null, null));
    initialized = false;
  }
}

// Dart port of the Universal Monetization frequency controller.
//
// The TypeScript package @brilliance/monetization-frequency-controller is the reference. This port
// must give the same answer for every check in schemas/conformance/frequency-vectors.json
// (bin/conformance.dart checks that). Its stored state uses the reference's JSON format.
import 'dart:async';
import 'dart:convert';

import 'policy.dart' show LimitCheck;

const int _dayMs = 24 * 60 * 60 * 1000;

/// Storage format version. Within a major version later SDKs only add fields; unknown fields and a
/// newer version number are kept and written back, so a downgrade neither resets limits nor drops data.
const int frequencyStateVersion = 1;

/// Bound on stored impression history.
const int _maxImpressions = 500;

/// Full-screen formats the user did not ask for share one budget (interstitial limits).
const Set<String> forcedFullscreenFormats = {'interstitial', 'app_open', 'rewarded_interstitial'};

/// Frequency settings (`frequency` in monetization.schema.json).
class FrequencyConfig {
  final int minimumCompletedSessions;
  final int minimumUsageSeconds;
  final int interstitialCooldownSeconds;
  final int maxInterstitialPerDay;
  final int maxInterstitialPerSession;
  final int maxRewardedPerDay;
  final int rewardedCooldownSeconds;
  const FrequencyConfig({
    required this.minimumCompletedSessions,
    required this.minimumUsageSeconds,
    required this.interstitialCooldownSeconds,
    required this.maxInterstitialPerDay,
    required this.maxInterstitialPerSession,
    required this.maxRewardedPerDay,
    required this.rewardedCooldownSeconds,
  });
  factory FrequencyConfig.fromJson(Map<String, Object?> j) {
    int n(String k) => (j[k] as num).toInt();
    return FrequencyConfig(
      minimumCompletedSessions: n('minimumCompletedSessions'),
      minimumUsageSeconds: n('minimumUsageSeconds'),
      interstitialCooldownSeconds: n('interstitialCooldownSeconds'),
      maxInterstitialPerDay: n('maxInterstitialPerDay'),
      maxInterstitialPerSession: n('maxInterstitialPerSession'),
      maxRewardedPerDay: n('maxRewardedPerDay'),
      rewardedCooldownSeconds: n('rewardedCooldownSeconds'),
    );
  }
}

/// Key-value storage (for example SharedPreferences). Errors are caught by the controller.
abstract class FrequencyStorage {
  Future<String?> get(String key);
  Future<void> set(String key, String value);
}

/// In-memory storage for tests.
class MemoryFrequencyStorage implements FrequencyStorage {
  final Map<String, String> values = {};
  @override
  Future<String?> get(String key) async => values[key];
  @override
  Future<void> set(String key, String value) async => values[key] = value;
}

class _Impression {
  final String f;
  final int t;
  const _Impression(this.f, this.t);
}

class _State {
  /// Fields as stored, including ones a newer SDK added.
  Map<String, Object?> extra;
  int v;
  int firstSeenAt;
  int completedSessions;
  num usageMs;
  int maxSeenAt;
  List<_Impression> impressions;
  _State(this.extra, this.v, this.firstSeenAt, this.completedSessions, this.usageMs, this.maxSeenAt, this.impressions);
  factory _State.empty(int now) => _State({}, frequencyStateVersion, now, 0, 0, now, []);

  static _State? tryParse(String raw) {
    final Object? o;
    try {
      o = jsonDecode(raw);
    } on FormatException {
      return null;
    }
    if (o is! Map<String, Object?>) return null;
    final v = o['v'];
    final imps = o['impressions'];
    if (v is! int || v < frequencyStateVersion) return null;
    if (o['firstSeenAt'] is! num || o['completedSessions'] is! num || o['usageMs'] is! num || o['maxSeenAt'] is! num) return null;
    if (imps is! List<Object?>) return null;
    final list = <_Impression>[];
    for (final i in imps) {
      if (i is! Map<String, Object?>) return null;
      final f = i['f'];
      final t = i['t'];
      if (f is! String || t is! num) return null;
      list.add(_Impression(f, t.toInt()));
    }
    return _State(Map.of(o), v, (o['firstSeenAt'] as num).toInt(), (o['completedSessions'] as num).toInt(),
        o['usageMs'] as num, (o['maxSeenAt'] as num).toInt(), list);
  }

  String encode() => jsonEncode({
        ...extra,
        'v': v,
        'firstSeenAt': firstSeenAt,
        'completedSessions': completedSessions,
        'usageMs': usageMs,
        'maxSeenAt': maxSeenAt,
        'impressions': [for (final i in impressions) {'f': i.f, 't': i.t}],
      });
}

/// Persistent frequency limiter (port of the TypeScript `FrequencyController`).
///
/// - Counts impressions, not requests.
/// - Daily limits use a rolling 24 h window; changing time zone or waiting for midnight resets nothing.
/// - If the device clock moves backwards, the latest time ever seen is used as "now".
/// - Cooldowns and daily counts survive restarts; the per-session cap resets with each session.
class FrequencyController {
  final FrequencyStorage _storage;
  final String _storageKey;
  final int Function() _clock;
  final Map<String, int> _sessionImpressions = {};
  _State _state;
  Future<void> _writeChain = Future.value();
  bool _rollbackDetected = false;
  bool _loaded = false;
  final String sessionId;

  FrequencyController({
    required FrequencyStorage storage,
    required String storageKey,
    int Function()? clock,
    String? sessionId,
  })  : _storage = storage,
        _storageKey = storageKey,
        _clock = clock ?? (() => DateTime.now().millisecondsSinceEpoch),
        _state = _State.empty((clock ?? (() => DateTime.now().millisecondsSinceEpoch))()),
        sessionId = sessionId ?? 's-${(clock ?? (() => DateTime.now().millisecondsSinceEpoch))().toRadixString(36)}';

  bool get clockRollbackDetected => _rollbackDetected;

  /// Loads stored state. Missing or corrupt state starts fresh; never throws. Activity recorded
  /// before loading is merged in.
  Future<void> load() async {
    final early = _state;
    _State? stored;
    try {
      final raw = await _storage.get(_storageKey);
      if (raw != null && raw.isNotEmpty) stored = _State.tryParse(raw);
    } catch (_) {
      // fall through with fresh state
    }
    if (stored != null && !_loaded) {
      final merged = [...stored.impressions, ...early.impressions]..sort((a, b) => a.t.compareTo(b.t));
      _state = _State(
        stored.extra,
        stored.v,
        stored.firstSeenAt < early.firstSeenAt ? stored.firstSeenAt : early.firstSeenAt,
        stored.completedSessions + early.completedSessions,
        stored.usageMs + early.usageMs,
        stored.maxSeenAt > early.maxSeenAt ? stored.maxSeenAt : early.maxSeenAt,
        merged,
      );
    }
    final hadEarlyActivity = early.completedSessions > 0 || early.usageMs > 0 || early.impressions.isNotEmpty;
    _loaded = true;
    _now();
    if (hadEarlyActivity) _persist();
  }

  int _now() {
    final real = _clock();
    if (real < _state.maxSeenAt) {
      _rollbackDetected = true;
      return _state.maxSeenAt;
    }
    _state.maxSeenAt = real;
    return real;
  }

  /// New-user protection (applies to forced formats; the policy engine decides that).
  LimitCheck checkNewUser(FrequencyConfig freq) {
    final sessions = _state.completedSessions;
    final usageSec = (_state.usageMs / 1000).floor();
    if (sessions < freq.minimumCompletedSessions || usageSec < freq.minimumUsageSeconds) {
      return LimitCheck(
        ok: false,
        code: 'NEW_USER_PROTECTION',
        reason: 'new user: $sessions/${freq.minimumCompletedSessions} sessions, $usageSec/${freq.minimumUsageSeconds}s usage',
      );
    }
    return const LimitCheck(ok: true);
  }

  /// Cooldown, daily and session limits for a format.
  LimitCheck check(String format, FrequencyConfig freq) {
    final now = _now();
    if (forcedFullscreenFormats.contains(format)) {
      return _checkBucket(forcedFullscreenFormats, now, freq.interstitialCooldownSeconds, freq.maxInterstitialPerDay,
          freq.maxInterstitialPerSession);
    }
    if (format == 'rewarded') {
      return _checkBucket(const {'rewarded'}, now, freq.rewardedCooldownSeconds, freq.maxRewardedPerDay, null);
    }
    // banner / native / house_ad: governed by placements, not impression budgets.
    return const LimitCheck(ok: true);
  }

  LimitCheck _checkBucket(Set<String> formats, int now, int cooldownSec, int perDay, int? perSession) {
    final inWindow = _state.impressions.where((i) => formats.contains(i.f) && i.t > now - _dayMs).map((i) => i.t).toList();
    if (inWindow.length >= perDay) {
      inWindow.sort();
      return LimitCheck(
        ok: false,
        code: 'DAILY_LIMIT_REACHED',
        reason: '${inWindow.length}/$perDay in the last 24h',
        retryAfterMs: inWindow.isEmpty ? null : inWindow.first + _dayMs - now,
      );
    }
    var session = 0;
    for (final f in formats) {
      session += _sessionImpressions[f] ?? 0;
    }
    if (perSession != null && session >= perSession) {
      return LimitCheck(ok: false, code: 'SESSION_LIMIT_REACHED', reason: '$session/$perSession this session');
    }
    int? last;
    for (final i in _state.impressions) {
      if (formats.contains(i.f) && (last == null || i.t > last)) last = i.t;
    }
    if (last != null && cooldownSec > 0) {
      final readyAt = last + cooldownSec * 1000;
      if (now < readyAt) {
        return LimitCheck(ok: false, code: 'COOLDOWN_ACTIVE', reason: 'cooldown ${cooldownSec}s', retryAfterMs: readyAt - now);
      }
    }
    return const LimitCheck(ok: true);
  }

  /// Records an actual impression (only when the provider reports one).
  void recordImpression(String format) {
    final t = _now();
    _state.impressions.add(_Impression(format, t));
    _sessionImpressions[format] = (_sessionImpressions[format] ?? 0) + 1;
    final cutoff = t - 2 * _dayMs;
    final kept = _state.impressions.where((i) => i.t > cutoff).toList();
    _state.impressions = kept.length > _maxImpressions ? kept.sublist(kept.length - _maxImpressions) : kept;
    _persist();
  }

  void recordSessionCompleted() {
    _now();
    _state.completedSessions += 1;
    _persist();
  }

  void addUsageMs(num ms) {
    if (!(ms > 0)) return;
    _state.usageMs += ms;
    _persist();
  }

  void _persist() {
    if (!_loaded) return;
    final payload = _state.encode();
    _writeChain = _writeChain.then((_) => _storage.set(_storageKey, payload)).catchError((Object _) {
      // storage failure must never affect the app
    });
  }

  /// Completes once every pending write has been attempted.
  Future<void> flush() => _writeChain;
}

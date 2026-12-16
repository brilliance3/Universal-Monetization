// Dart port of the Universal Monetization AI usage engine (pure functions).
//
// The TypeScript package @brilliance/monetization-usage-engine is the reference. This port must
// give the same decisions, grant outcomes and states for every step in
// schemas/conformance/usage-vectors.json (bin/conformance.dart checks that). The state uses the
// reference's JSON format, so a server and a client can share it.
//
// A client-side counter can be reset by reinstalling the app: run the same functions on the
// server too, against the server's copy of the state.

import 'dart:async';
import 'dart:convert';
import 'dart:math' show max;

import 'frequency.dart' show FrequencyStorage;

const int _dayMs = 24 * 60 * 60 * 1000;

/// Storage format version. A later version may only add fields.
const int aiUsageStateVersion = 1;

/// Grant references kept for duplicate detection.
const int _maxRefs = 200;

class AiTierConfig {
  final String id;
  final String? entitlement;

  /// `null` = no daily limit.
  final int? dailyQuota;

  /// `null` = no monthly limit.
  final int? monthlyQuota;
  const AiTierConfig({required this.id, this.entitlement, this.dailyQuota, this.monthlyQuota});

  factory AiTierConfig.fromJson(Map<String, Object?> j) => AiTierConfig(
        id: j['id'] as String,
        entitlement: j['entitlement'] as String?,
        dailyQuota: (j['dailyQuota'] as num?)?.toInt(),
        monthlyQuota: (j['monthlyQuota'] as num?)?.toInt(),
      );
}

class AiRewardedTopUp {
  final bool enabled;
  final int unitsPerAd;
  final int maxPerDay;
  const AiRewardedTopUp({required this.enabled, required this.unitsPerAd, required this.maxPerDay});
}

/// The `ai` section of monetization.schema.json (validated by the TypeScript config-schema).
class AiUsageConfig {
  final bool enabled;
  final String unitLabel;
  final String freeTier;
  final List<AiTierConfig> tiers;
  final AiRewardedTopUp rewardedTopUp;
  final bool dataSharingConsentRequired;
  const AiUsageConfig({
    required this.enabled,
    required this.unitLabel,
    required this.freeTier,
    required this.tiers,
    required this.rewardedTopUp,
    required this.dataSharingConsentRequired,
  });

  factory AiUsageConfig.fromJson(Map<String, Object?> j) {
    final top = j['rewardedTopUp'] as Map<String, Object?>;
    return AiUsageConfig(
      enabled: j['enabled'] as bool,
      unitLabel: j['unitLabel'] as String,
      freeTier: j['freeTier'] as String,
      tiers: (j['tiers'] as List<Object?>).map((t) => AiTierConfig.fromJson(t as Map<String, Object?>)).toList(),
      rewardedTopUp: AiRewardedTopUp(
        enabled: top['enabled'] as bool,
        unitsPerAd: (top['unitsPerAd'] as num).toInt(),
        maxPerDay: (top['maxPerDay'] as num).toInt(),
      ),
      dataSharingConsentRequired: j['dataSharingConsentRequired'] as bool,
    );
  }
}

/// Per-user usage state. Unknown fields from a newer version are kept in [extra] and written back.
class AiUsageState {
  int v;
  int day;
  int dayUsed;
  String month;
  int monthUsed;
  int topUpsToday;
  int bonus;
  int credits;
  List<String> refs;
  bool? dataSharingConsent;
  int maxSeenAt;
  final Map<String, Object?> extra;

  AiUsageState({
    required this.v,
    required this.day,
    required this.dayUsed,
    required this.month,
    required this.monthUsed,
    required this.topUpsToday,
    required this.bonus,
    required this.credits,
    required this.refs,
    required this.dataSharingConsent,
    required this.maxSeenAt,
    Map<String, Object?>? extra,
  }) : extra = extra ?? {};

  AiUsageState copy() => AiUsageState(
        v: v, day: day, dayUsed: dayUsed, month: month, monthUsed: monthUsed, topUpsToday: topUpsToday,
        bonus: bonus, credits: credits, refs: List.of(refs), dataSharingConsent: dataSharingConsent,
        maxSeenAt: maxSeenAt, extra: Map.of(extra),
      );

  Map<String, Object?> toJson() => {
        ...extra,
        'v': v, 'day': day, 'dayUsed': dayUsed, 'month': month, 'monthUsed': monthUsed, 'topUpsToday': topUpsToday,
        'bonus': bonus, 'credits': credits, 'refs': List.of(refs), 'dataSharingConsent': dataSharingConsent,
        'maxSeenAt': maxSeenAt,
      };

  static const _known = {'v', 'day', 'dayUsed', 'month', 'monthUsed', 'topUpsToday', 'bonus', 'credits', 'refs', 'dataSharingConsent', 'maxSeenAt'};

  /// Parses stored state; `null` when it is not a valid state (start fresh then).
  static AiUsageState? fromJson(Object? json) {
    if (json is! Map) return null;
    bool count(String k) => json[k] is num && (json[k] as num).isFinite && (json[k] as num) >= 0;
    final v = json['v'];
    if (v is! num || v != v.floor() || v < aiUsageStateVersion) return null;
    if (!['day', 'dayUsed', 'monthUsed', 'topUpsToday', 'bonus', 'credits', 'maxSeenAt'].every(count)) return null;
    final month = json['month'];
    if (month is! String || !RegExp(r'^\d{4}-\d{2}$').hasMatch(month)) return null;
    final refs = json['refs'];
    if (refs is! List || refs.any((r) => r is! String)) return null;
    final consent = json['dataSharingConsent'];
    if (!json.containsKey('dataSharingConsent') || (consent != null && consent is! bool)) return null;
    int n(String k) => (json[k] as num).toInt();
    return AiUsageState(
      v: v.toInt(), day: n('day'), dayUsed: n('dayUsed'), month: month, monthUsed: n('monthUsed'),
      topUpsToday: n('topUpsToday'), bonus: n('bonus'), credits: n('credits'), refs: refs.cast<String>().toList(),
      dataSharingConsent: consent as bool?, maxSeenAt: n('maxSeenAt'),
      extra: {for (final e in json.entries) if (!_known.contains(e.key)) e.key as String: e.value},
    );
  }
}

class AiUsageDecision {
  final bool allowed;
  final String code;
  final String tier;
  final int? quotaRemaining;
  final int bonusRemaining;
  final int credits;
  final int? totalRemaining;
  final List<String> offers;
  final int dailyResetAt;
  const AiUsageDecision({
    required this.allowed,
    required this.code,
    required this.tier,
    required this.quotaRemaining,
    required this.bonusRemaining,
    required this.credits,
    required this.totalRemaining,
    required this.offers,
    required this.dailyResetAt,
  });

  Map<String, Object?> toJson() => {
        'allowed': allowed, 'code': code, 'tier': tier, 'quotaRemaining': quotaRemaining, 'bonusRemaining': bonusRemaining,
        'credits': credits, 'totalRemaining': totalRemaining, 'offers': offers, 'dailyResetAt': dailyResetAt,
      };
}

/// `now` in ms since the epoch; `dayOffsetMinutes` moves the day boundary (540 = midnight in Seoul).
class AiUsageTiming {
  final int now;
  final int dayOffsetMinutes;
  const AiUsageTiming(this.now, [this.dayOffsetMinutes = 0]);
  AiUsageTiming at(int ms) => AiUsageTiming(ms, dayOffsetMinutes);
  int get _shifted => now + dayOffsetMinutes * 60000;
}

int dayIndexOf(AiUsageTiming t) => (t._shifted / _dayMs).floor();

String monthKeyOf(AiUsageTiming t) {
  final d = DateTime.fromMillisecondsSinceEpoch(t._shifted, isUtc: true);
  return '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}';
}

AiUsageState emptyAiUsageState(AiUsageTiming t) => AiUsageState(
      v: aiUsageStateVersion, day: dayIndexOf(t), dayUsed: 0, month: monthKeyOf(t), monthUsed: 0,
      topUpsToday: 0, bonus: 0, credits: 0, refs: [], dataSharingConsent: null, maxSeenAt: t.now,
    );

/// A new day clears daily usage, top-ups and bonus; a new month clears monthly usage.
/// A clock moved backwards never re-opens a day that already passed.
AiUsageState rollAiUsageState(AiUsageState state, AiUsageTiming t) {
  final at = t.at(t.now > state.maxSeenAt ? t.now : state.maxSeenAt);
  final day = dayIndexOf(at);
  final month = monthKeyOf(at);
  final next = state.copy()..maxSeenAt = at.now;
  if (day > state.day) {
    next
      ..day = day
      ..dayUsed = 0
      ..topUpsToday = 0
      ..bonus = 0;
  }
  if (month.compareTo(state.month) > 0) {
    next
      ..month = month
      ..monthUsed = 0;
  }
  return next;
}

List<double> _capacity(AiTierConfig t) =>
    [t.dailyQuota?.toDouble() ?? double.infinity, t.monthlyQuota?.toDouble() ?? double.infinity];

bool _larger(AiTierConfig a, AiTierConfig b) {
  final x = _capacity(a);
  final y = _capacity(b);
  return x[0] != y[0] ? x[0] > y[0] : x[1] > y[1];
}

/// The owned tier with the largest quota; the free tier when none is owned.
AiTierConfig resolveAiTier(AiUsageConfig ai, Iterable<String> products) {
  final owned = products.toSet();
  var best = ai.tiers.firstWhere((t) => t.id == ai.freeTier, orElse: () => ai.tiers.first);
  for (final t in ai.tiers) {
    if (t.entitlement != null && owned.contains(t.entitlement) && _larger(t, best)) best = t;
  }
  return best;
}

int? _quotaRemaining(AiUsageState s, AiTierConfig tier) {
  final d = tier.dailyQuota == null ? null : max(0, tier.dailyQuota! - s.dayUsed);
  final m = tier.monthlyQuota == null ? null : max(0, tier.monthlyQuota! - s.monthUsed);
  if (d == null) return m;
  if (m == null) return d;
  return d < m ? d : m;
}

/// Whether a request of [units] may go ahead now, and what to offer if not. Pure.
AiUsageDecision evaluateAiUsage(AiUsageConfig ai, AiUsageState input, Iterable<String> products, AiUsageTiming t, {num units = 1}) {
  final state = rollAiUsageState(input, t);
  final floored = units.isFinite ? units.floor() : 1;
  final need = floored < 1 ? 1 : floored;
  final tier = resolveAiTier(ai, products);
  final quota = _quotaRemaining(state, tier);
  final total = quota == null ? null : quota + state.bonus + state.credits;
  AiUsageDecision decide(bool allowed, String code, List<String> offers) => AiUsageDecision(
        allowed: allowed, code: code, tier: tier.id, quotaRemaining: quota, bonusRemaining: state.bonus,
        credits: state.credits, totalRemaining: total, offers: offers,
        dailyResetAt: (state.day + 1) * _dayMs - t.dayOffsetMinutes * 60000,
      );
  if (!ai.enabled) return decide(false, 'AI_DISABLED', const []);
  if (ai.dataSharingConsentRequired && state.dataSharingConsent != true) return decide(false, 'AI_CONSENT_REQUIRED', const []);
  if (total == null || total >= need) return decide(true, 'ALLOWED', const []);

  final monthlyBlocks = tier.monthlyQuota != null && state.monthUsed >= tier.monthlyQuota!;
  final offers = <String>[];
  final top = ai.rewardedTopUp;
  // Ads for units are offered on the free tier only: paying users are never asked to watch ads.
  if (top.enabled && top.maxPerDay > 0 && state.topUpsToday < top.maxPerDay && tier.id == ai.freeTier && total + top.unitsPerAd >= need) {
    offers.add('rewarded_top_up');
  }
  if (ai.tiers.any((x) => x.entitlement != null && _larger(x, tier))) offers.add('upgrade');
  return decide(false, monthlyBlocks ? 'MONTHLY_QUOTA_REACHED' : 'DAILY_QUOTA_REACHED', offers);
}

/// Record [units] spent (after the AI call succeeded): quota, then bonus, then credits.
/// Usage beyond the balance is still counted against the quota.
AiUsageState consumeAiUsage(AiUsageState state, AiTierConfig tier, num units, AiUsageTiming t) {
  final next = rollAiUsageState(state, t);
  final floored = units.isFinite ? units.floor() : 0;
  var left = floored < 0 ? 0 : floored;
  final q = _quotaRemaining(next, tier) ?? left;
  final fromQuota = left < q ? left : q;
  left -= fromQuota;
  final fromBonus = left < next.bonus ? left : next.bonus;
  left -= fromBonus;
  final fromCredits = left < next.credits ? left : next.credits;
  left -= fromCredits;
  next
    ..dayUsed += fromQuota + left
    ..monthUsed += fromQuota + left
    ..bonus -= fromBonus
    ..credits -= fromCredits;
  return next;
}

/// `rewarded_top_up` (bonus for today) or `purchase` (credits that never expire). [ref] is the
/// idempotency key: the verified reward transaction id or the store transaction id.
class AiGrant {
  final String kind;
  final String ref;
  final num? units;
  const AiGrant({required this.kind, required this.ref, this.units});
}

class AiGrantResult {
  final AiUsageState state;

  /// `granted`, `duplicate`, `limit_reached`, `disabled` or `invalid`.
  final String outcome;
  const AiGrantResult(this.state, this.outcome);
}

AiGrantResult grantAiUnits(AiUsageState state, AiUsageConfig ai, AiGrant grant, AiUsageTiming t) {
  final next = rollAiUsageState(state, t);
  if (grant.ref.isEmpty) return AiGrantResult(next, 'invalid');
  if (next.refs.contains(grant.ref)) return AiGrantResult(next, 'duplicate');
  if (grant.kind == 'rewarded_top_up') {
    if (!ai.enabled || !ai.rewardedTopUp.enabled) return AiGrantResult(next, 'disabled');
    if (next.topUpsToday >= ai.rewardedTopUp.maxPerDay) return AiGrantResult(next, 'limit_reached');
    next
      ..topUpsToday += 1
      ..bonus += ai.rewardedTopUp.unitsPerAd;
  } else {
    final units = grant.units;
    if (units == null || !units.isFinite || units != units.floor() || units <= 0) return AiGrantResult(next, 'invalid');
    next.credits += units.toInt();
  }
  next.refs = [...next.refs, grant.ref];
  if (next.refs.length > _maxRefs) next.refs = next.refs.sublist(next.refs.length - _maxRefs);
  return AiGrantResult(next, 'granted');
}


/// Persistent client-side meter (the reference's `AiUsageMeter`). Never throws: storage errors are
/// ignored and corrupt state starts fresh — except purchased credits, which the app should restore
/// from its server or the store. Stores the same JSON as the reference under [storageKey].
///
/// For display and for skipping calls that would be refused anyway; the server must enforce the
/// quota on its own copy of the state.
class AiUsageMeter {
  final FrequencyStorage _storage;
  final String _storageKey;
  final int Function() _clock;
  final int _dayOffsetMinutes;
  AiUsageConfig _config;
  List<String> _products = const [];
  AiUsageState _state;
  Future<void> _writeChain = Future.value();
  bool _loaded = false;

  AiUsageMeter({
    required FrequencyStorage storage,
    required String storageKey,
    required AiUsageConfig config,
    int Function()? clock,
    int dayOffsetMinutes = 0,
  })  : _storage = storage,
        _storageKey = storageKey,
        _config = config,
        _clock = clock ?? (() => DateTime.now().millisecondsSinceEpoch),
        _dayOffsetMinutes = dayOffsetMinutes,
        _state = emptyAiUsageState(AiUsageTiming((clock ?? (() => DateTime.now().millisecondsSinceEpoch))(), dayOffsetMinutes));

  AiUsageTiming _timing() => AiUsageTiming(_clock(), _dayOffsetMinutes);

  /// Loads the stored state. Activity before loading is merged in, never lost.
  Future<void> load() async {
    try {
      final raw = await _storage.get(_storageKey);
      final stored = raw == null || raw.isEmpty ? null : AiUsageState.fromJson(jsonDecode(raw));
      if (stored != null && !_loaded) {
        final early = _state;
        final merged = rollAiUsageState(stored, AiUsageTiming(max(_clock(), early.maxSeenAt), _dayOffsetMinutes));
        final sameDay = merged.day == early.day;
        final sameMonth = merged.month == early.month;
        if (sameDay) {
          merged
            ..dayUsed += early.dayUsed
            ..bonus += early.bonus
            ..topUpsToday += early.topUpsToday;
        }
        if (sameMonth) merged.monthUsed += early.monthUsed;
        merged.credits += early.credits;
        final refs = [...merged.refs, ...early.refs.where((r) => !merged.refs.contains(r))];
        merged.refs = refs.length > _maxRefs ? refs.sublist(refs.length - _maxRefs) : refs;
        if (early.dataSharingConsent != null) merged.dataSharingConsent = early.dataSharingConsent;
        _state = merged;
      }
    } catch (_) {
      // corrupt or unreadable: keep the in-memory state
    }
    _loaded = true;
    await _persist();
  }

  /// Replaces the AI config (after a remote config update).
  void setConfig(AiUsageConfig config) => _config = config;

  /// Entitlement / product ids the user owns; they select the tier.
  void setProducts(Iterable<String> products) => _products = List.unmodifiable(products);

  /// Records the user's answer to the data-sharing permission request. Withdrawal is `false`.
  Future<void> setDataSharingConsent(bool granted) {
    _state = rollAiUsageState(_state, _timing())..dataSharingConsent = granted;
    return _persist();
  }

  AiTierConfig get tier => resolveAiTier(_config, _products);

  AiUsageDecision check({num units = 1}) => evaluateAiUsage(_config, _state, _products, _timing(), units: units);

  /// Records units spent by a request that went ahead.
  Future<AiUsageDecision> record({num units = 1}) async {
    _state = consumeAiUsage(_state, tier, units, _timing());
    await _persist();
    return check();
  }

  /// Settles a grant; only a granted one is written.
  Future<String> grant(AiGrant grant) async {
    final r = grantAiUnits(_state, _config, grant, _timing());
    _state = r.state;
    if (r.outcome == 'granted') await _persist();
    return r.outcome;
  }

  /// Replaces the local state with the server's authoritative copy (JSON as the server sends it).
  /// Returns `false` and changes nothing when it is not a valid state.
  Future<bool> replaceState(Object? json) async {
    final s = AiUsageState.fromJson(json);
    if (s == null) return false;
    // Fields a newer SDK stored locally stay unless the server's copy has them too (as the reference).
    final extra = {..._state.extra, ...s.extra};
    _state = rollAiUsageState(s, _timing());
    _state.extra
      ..clear()
      ..addAll(extra);
    await _persist();
    return true;
  }

  AiUsageState snapshot() => rollAiUsageState(_state, _timing());

  Future<void> _persist() {
    if (!_loaded) return _writeChain;
    final payload = jsonEncode(_state.toJson());
    _writeChain = _writeChain.then((_) => _storage.set(_storageKey, payload)).catchError((Object _) {
      // storage failure must never affect the app
    });
    return _writeChain;
  }
}

// Checks the Dart ports against the TypeScript reference vectors: the policy engine against
// policy-vectors.json, the frequency controller against frequency-vectors.json, the session against
// session-vectors.json and the AI usage engine against usage-vectors.json (plus its storage-backed
// meter against the reference's unit-test cases).
// Usage: dart run bin/conformance.dart [path/to/schemas/conformance]
// Exit code 0 when every vector matches, 1 otherwise.
import 'dart:convert';
import 'dart:io';

import 'package:brilliance_monetization_policy/frequency.dart';
import 'package:brilliance_monetization_policy/policy.dart';
import 'package:brilliance_monetization_policy/session.dart';
import 'package:brilliance_monetization_policy/usage.dart';

bool deepEquals(Object? a, Object? b) {
  if (a is Map && b is Map) {
    if (a.length != b.length) return false;
    for (final k in a.keys) {
      if (!b.containsKey(k) || !deepEquals(a[k], b[k])) return false;
    }
    return true;
  }
  if (a is List && b is List) {
    if (a.length != b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (!deepEquals(a[i], b[i])) return false;
    }
    return true;
  }
  if (a is num && b is num) return a == b;
  return a == b;
}

Map<String, Object?> limitJson(LimitCheck c) => {
      'ok': c.ok,
      if (c.code != null) 'code': c.code,
      if (c.retryAfterMs != null) 'retryAfterMs': c.retryAfterMs,
    };

/// Returns the number of differing policy vectors.
int checkPolicy(String dir) {
  final doc = jsonDecode(File('$dir/policy-vectors.json').readAsStringSync()) as Map<String, Object?>;
  final configs = (doc['configs'] as Map<String, Object?>).map((k, v) => MapEntry(k, PolicyConfig.fromJson(v as Map<String, Object?>)));
  final vectors = (doc['vectors'] as List<Object?>).cast<Map<String, Object?>>();
  var failed = 0;
  for (final v in vectors) {
    final config = configs[v['config']]!;
    final input = PolicyInput.fromJson(v['input'] as Map<String, Object?>, config);
    final actual = evaluatePolicy(input).toJson()..remove('reason');
    if (!deepEquals(actual, v['expected'])) {
      failed++;
      stderr.writeln('✖ ${v['id']}\n  expected ${jsonEncode(v['expected'])}\n  actual   ${jsonEncode(actual)}');
    }
  }
  if (failed == 0) stdout.writeln('✔ ${vectors.length} policy vectors match the TypeScript reference (format version ${doc['version']})');
  return failed;
}

/// Replays every frequency scenario; returns the number of differing checks.
Future<int> checkFrequency(String dir) async {
  final doc = jsonDecode(File('$dir/frequency-vectors.json').readAsStringSync()) as Map<String, Object?>;
  final startMs = (doc['startMs'] as num).toInt();
  final scenarios = (doc['scenarios'] as List<Object?>).cast<Map<String, Object?>>();
  var failed = 0;
  var checks = 0;
  for (final s in scenarios) {
    final freq = FrequencyConfig.fromJson(s['frequency'] as Map<String, Object?>);
    final storage = MemoryFrequencyStorage();
    var t = startMs;
    var session = 0;
    Future<FrequencyController> open() async {
      final c = FrequencyController(storage: storage, storageKey: 'freq', clock: () => t, sessionId: 's${++session}');
      await c.load();
      return c;
    }

    var fc = await open();
    final steps = (s['steps'] as List<Object?>).cast<Map<String, Object?>>();
    for (var i = 0; i < steps.length; i++) {
      final step = steps[i];
      LimitCheck? actual;
      switch (step['op']) {
        case 'advance':
          t += (step['ms'] as num).toInt();
        case 'setClock':
          t = startMs + (step['ms'] as num).toInt();
        case 'impression':
          fc.recordImpression(step['format'] as String);
        case 'sessionCompleted':
          fc.recordSessionCompleted();
        case 'usage':
          fc.addUsageMs(step['ms'] as num);
        case 'restart':
          await fc.flush();
          fc = await open();
        case 'check':
          actual = fc.check(step['format'] as String, freq);
        case 'checkNewUser':
          actual = fc.checkNewUser(freq);
        default:
          stderr.writeln('✖ ${s['id']} step $i: unknown op ${step['op']}');
          failed++;
      }
      if (actual != null) {
        checks++;
        final got = limitJson(actual);
        if (!deepEquals(got, step['expected'])) {
          failed++;
          stderr.writeln('✖ ${s['id']} step $i (${step['op']})\n  expected ${jsonEncode(step['expected'])}\n  actual   ${jsonEncode(got)}');
        }
      }
    }
  }
  if (failed == 0) {
    stdout.writeln('✔ ${scenarios.length} frequency scenarios ($checks checks) match the TypeScript reference (format version ${doc['version']})');
  }
  return failed;
}

Map<String, Object?> decisionJson(PolicyDecision d) => {
      'allowed': d.allowed,
      'code': d.code,
      if (d.retryAfterMs != null) 'retryAfterMs': d.retryAfterMs,
    };

/// Replays every session scenario against the Dart core port; returns the number of differing steps.
Future<int> checkSession(String dir) async {
  final doc = jsonDecode(File('$dir/session-vectors.json').readAsStringSync()) as Map<String, Object?>;
  final startMs = (doc['startMs'] as num).toInt();
  final scenarios = (doc['scenarios'] as List<Object?>).cast<Map<String, Object?>>();
  var failed = 0;
  var checks = 0;
  for (final s in scenarios) {
    var t = startMs;
    final prov = s['provider'] as Map<String, Object?>;
    final provider = MockProvider(
      formats: (prov['formats'] as List<Object?>?)?.cast<String>().toSet(),
      failInitialize: prov['failInitialize'] as bool,
    );
    var id = 0;
    final initial = s['initialConsent'] as Map<String, Object?>?;
    final m = Monetization(
      appId: 'session-vectors',
      config: SessionConfig.fromJson(s['config'] as Map<String, Object?>),
      provider: provider,
      clock: () => t,
      initialConsent: initial == null ? null : ConsentState.fromJson(initial),
      age: s['age'] as String,
      online: s['online'] as bool,
      testMode: s['testMode'] as bool,
      idGenerator: () => 'id-${++id}',
    );
    var seen = 0;
    final steps = (s['steps'] as List<Object?>).cast<Map<String, Object?>>();
    for (var i = 0; i < steps.length; i++) {
      final step = steps[i];
      Object? actual;
      var observing = true;
      switch (step['op']) {
        case 'advance':
          t += (step['ms'] as num).toInt();
          observing = false;
        case 'context':
          m.setContext(step['context'] as String);
          observing = false;
        case 'consent':
          m.setConsent(ConsentState.fromJson(step['consent'] as Map<String, Object?>));
          observing = false;
        case 'age':
          m.setAge(step['age'] as String);
          observing = false;
        case 'online':
          m.setOnline(step['online'] as bool);
          observing = false;
        case 'adsRemoved':
          m.setAdsRemoved(step['value'] as bool);
          observing = false;
        case 'runtimeEnabled':
          m.setEnabled(step['value'] as bool);
          observing = false;
        case 'sessionCompleted':
          m.recordSessionCompleted();
          observing = false;
        case 'ready':
          provider.setReady(step['format'] as String, step['ready'] as bool);
          observing = false;
        case 'enqueue':
          provider.enqueue(step['format'] as String, (step['outcomes'] as List<Object?>).cast<String>());
          observing = false;
        case 'dispose':
          await m.dispose();
          observing = false;
        case 'initialize':
          final r = await m.initialize();
          actual = {'adsActive': r.adsActive, 'providerStatus': r.providerStatus};
        case 'check':
          actual = decisionJson(m.check(step['format'] as String));
        case 'canShow':
          actual = decisionJson(await m.canShow(step['format'] as String));
        case 'preload':
          actual = await m.preload(step['format'] as String);
        case 'show':
          final r = await m.show(step['format'] as String);
          actual = {'status': r.status, 'code': r.decision.code};
        case 'showRewarded':
          final r = await m.showRewarded(RewardSpec(type: 'coins', amount: 10, affectsCompetitiveOutcome: step['competitive'] == true));
          actual = {'status': r.status, 'code': r.decision.code, 'rewardOutcome': r.rewardOutcome, 'rewardGranted': r.rewardGranted};
        case 'calls':
          final fresh = provider.calls.sublist(seen).where((c) => c.$1 == 'initialize' || c.$1 == 'preload' || c.$1 == 'show' || c.$1 == 'destroy');
          seen = provider.calls.length;
          actual = [
            for (final c in fresh)
              if (c.$1 == 'initialize')
                {'method': 'initialize', 'options': (c.$3 as ProviderConfig).requestOptions.toJson(), 'testMode': (c.$3 as ProviderConfig).testMode}
              else if (c.$1 == 'show' || c.$1 == 'preload')
                {'method': c.$1, 'format': c.$2, 'options': (c.$3 as AdRequest).options?.toJson()}
              else
                {'method': 'destroy'},
          ];
        default:
          stderr.writeln('✖ ${s['id']} step $i: unknown op ${step['op']}');
          failed++;
          observing = false;
      }
      if (!observing) continue;
      checks++;
      if (!deepEquals(actual, step['expected'])) {
        failed++;
        stderr.writeln('✖ ${s['id']} step $i (${step['op']} ${step['format'] ?? ''})\n  expected ${jsonEncode(step['expected'])}\n  actual   ${jsonEncode(actual)}');
      }
    }
  }
  if (failed == 0) {
    stdout.writeln('✔ ${scenarios.length} session scenarios ($checks steps) match the TypeScript reference (format version ${doc['version']})');
  }
  return failed;
}

class _FailingStorage implements FrequencyStorage {
  @override
  Future<String?> get(String key) async => throw StateError('read failed');
  @override
  Future<void> set(String key, String value) async => throw StateError('write failed');
}

/// Stored-state handling the vectors cannot show; returns the number of failed checks.
Future<int> checkStorage() async {
  var failed = 0;
  void expect(bool ok, String what) {
    if (!ok) {
      failed++;
      stderr.writeln('✖ storage: $what');
    }
  }

  const freq = FrequencyConfig(minimumCompletedSessions: 3, minimumUsageSeconds: 0, interstitialCooldownSeconds: 600,
      maxInterstitialPerDay: 3, maxInterstitialPerSession: 2, maxRewardedPerDay: 5, rewardedCooldownSeconds: 0);
  const t0 = 1767225600000;
  // State written by a newer SDK: version 2 and an unknown field are kept and written back.
  final newer = MemoryFrequencyStorage()
    ..values['k'] = jsonEncode({
      'v': 2, 'firstSeenAt': t0, 'completedSessions': 3, 'usageMs': 1500.5, 'maxSeenAt': t0,
      'impressions': [{'f': 'interstitial', 't': t0}], 'future': {'x': [1, 'two']},
    });
  final a = FrequencyController(storage: newer, storageKey: 'k', clock: () => t0 + 1000);
  await a.load();
  expect(a.checkNewUser(freq).ok, 'newer state keeps completed sessions');
  expect(a.check('interstitial', freq).code == 'COOLDOWN_ACTIVE', 'newer state keeps impressions');
  a.recordSessionCompleted();
  await a.flush();
  final saved = jsonDecode(newer.values['k']!) as Map<String, Object?>;
  expect(saved['v'] == 2 && deepEquals(saved['future'], {'x': [1, 'two']}) && saved['completedSessions'] == 4,
      'newer version and unknown fields are written back');
  // Corrupt or invalid state starts fresh.
  for (final raw in ['{not json', '[]', '{"v":0}', '{"v":1,"firstSeenAt":0,"completedSessions":5,"usageMs":0,"maxSeenAt":0,"impressions":[{"f":1,"t":0}]}']) {
    final st = MemoryFrequencyStorage()..values['k'] = raw;
    final c = FrequencyController(storage: st, storageKey: 'k', clock: () => t0);
    await c.load();
    expect(!c.checkNewUser(freq).ok, 'invalid state starts fresh: $raw');
  }
  // A failing storage never throws.
  final f = FrequencyController(storage: _FailingStorage(), storageKey: 'k', clock: () => t0);
  await f.load();
  f.recordImpression('interstitial');
  await f.flush();
  expect(f.check('interstitial', freq).code == 'COOLDOWN_ACTIVE', 'failing storage keeps working in memory');
  if (failed == 0) stdout.writeln('✔ stored-state checks pass (newer versions, corrupt data, failing storage)');
  return failed;
}

/// Replays every AI usage scenario; returns the number of differing steps.
int checkUsage(String dir) {
  final doc = jsonDecode(File('$dir/usage-vectors.json').readAsStringSync()) as Map<String, Object?>;
  final startMs = (doc['startMs'] as num).toInt();
  final scenarios = (doc['scenarios'] as List<Object?>).cast<Map<String, Object?>>();
  var failed = 0;
  var compared = 0;
  for (final s in scenarios) {
    final ai = AiUsageConfig.fromJson(s['ai'] as Map<String, Object?>);
    final offset = (s['dayOffsetMinutes'] as num).toInt();
    var now = startMs;
    AiUsageTiming t() => AiUsageTiming(now, offset);
    var state = emptyAiUsageState(t());
    final steps = (s['steps'] as List<Object?>).cast<Map<String, Object?>>();
    for (var i = 0; i < steps.length; i++) {
      final step = steps[i];
      final products = ((step['products'] as List<Object?>?) ?? const []).cast<String>();
      Object? actual;
      Object? expected;
      switch (step['op']) {
        case 'advance':
          now += (step['ms'] as num).toInt();
        case 'setClock':
          now = startMs + (step['ms'] as num).toInt();
        case 'consent':
          state = state.copy()..dataSharingConsent = step['granted'] as bool?;
        case 'tier':
          actual = resolveAiTier(ai, products).id;
          expected = step['expected'];
        case 'evaluate':
          actual = evaluateAiUsage(ai, state, products, t(), units: (step['units'] as num?) ?? 1).toJson();
          expected = step['expected'];
        case 'consume':
          state = consumeAiUsage(state, resolveAiTier(ai, products), step['units'] as num, t());
          actual = state.toJson();
          expected = step['expectedState'];
        case 'grant':
          final g = step['grant'] as Map<String, Object?>;
          final r = grantAiUnits(state, ai, AiGrant(kind: g['kind'] as String, ref: g['ref'] as String, units: g['units'] as num?), t());
          state = r.state;
          actual = {'outcome': r.outcome, 'state': state.toJson()};
          expected = {'outcome': step['expected'], 'state': step['expectedState']};
        default:
          stderr.writeln('✖ ${s['id']} step $i: unknown op ${step['op']}');
          failed++;
          continue;
      }
      if (expected == null && actual == null) continue;
      compared++;
      if (!deepEquals(actual, expected)) {
        failed++;
        stderr.writeln('✖ ${s['id']} step $i (${step['op']})\n  expected ${jsonEncode(expected)}\n  actual   ${jsonEncode(actual)}');
      }
    }
  }
  if (failed == 0) stdout.writeln('✔ ${scenarios.length} AI usage scenarios ($compared compared steps) match the TypeScript reference (format version ${doc['version']})');
  // Stored state: a newer version and unknown fields survive a round trip; invalid state is rejected.
  final newer = AiUsageState.fromJson({
    'v': 2, 'day': 1, 'dayUsed': 0, 'month': '2026-01', 'monthUsed': 0, 'topUpsToday': 0, 'bonus': 0, 'credits': 3,
    'refs': ['a'], 'dataSharingConsent': true, 'maxSeenAt': 0, 'future': [1, 'x'],
  });
  if (newer == null || newer.toJson()['v'] != 2 || !deepEquals(newer.toJson()['future'], [1, 'x'])) {
    failed++;
    stderr.writeln('✖ usage state: newer version and unknown fields must be kept');
  }
  for (final bad in <Object?>[null, [], {'v': 0}, {'v': 1, 'day': 0, 'dayUsed': 0, 'month': '2026-01', 'monthUsed': 0, 'topUpsToday': 0, 'bonus': 0, 'credits': 0, 'refs': [], 'maxSeenAt': 0}, {'v': 1, 'day': 0, 'dayUsed': -1, 'month': '2026-01', 'monthUsed': 0, 'topUpsToday': 0, 'bonus': 0, 'credits': 0, 'refs': [], 'dataSharingConsent': null, 'maxSeenAt': 0}]) {
    if (AiUsageState.fromJson(bad) != null) {
      failed++;
      stderr.writeln('✖ usage state: ${jsonEncode(bad)} must be rejected');
    }
  }
  return failed;
}

/// The storage-backed AI usage meter, checked against the reference's own unit-test cases
/// (tests/unit/usage-engine.test.ts, `AiUsageMeter`); returns the number of failed checks.
Future<int> checkUsageMeter() async {
  var failed = 0;
  void expect(bool ok, String what) {
    if (!ok) {
      failed++;
      stderr.writeln('✖ usage meter: $what');
    }
  }

  const day = 24 * 60 * 60 * 1000;
  final t0 = DateTime.utc(2026, 1, 10, 12).millisecondsSinceEpoch;
  AiUsageConfig ai({bool enabled = true}) => AiUsageConfig.fromJson({
        'enabled': enabled, 'unitLabel': 'request', 'freeTier': 'free',
        'tiers': [
          {'id': 'free', 'dailyQuota': 5, 'monthlyQuota': 50},
          {'id': 'plus', 'entitlement': 'ai_plus', 'dailyQuota': 100, 'monthlyQuota': 1000},
          {'id': 'pro', 'entitlement': 'ai_pro', 'dailyQuota': null, 'monthlyQuota': 5000},
        ],
        'rewardedTopUp': {'enabled': true, 'unitsPerAd': 3, 'maxPerDay': 2},
        'dataSharingConsentRequired': true,
      });
  var now = t0;
  int clock() => now;
  Future<AiUsageMeter> meter(FrequencyStorage storage) async {
    final m = AiUsageMeter(storage: storage, storageKey: 'ai', config: ai(), clock: clock);
    await m.load();
    return m;
  }

  Map<String, Object?> consented() => (emptyAiUsageState(AiUsageTiming(t0, 0))..dataSharingConsent = true).toJson();

  // Usage across restarts, with consent, tier and grants.
  {
    final storage = MemoryFrequencyStorage();
    final a = await meter(storage);
    expect(a.check().code == 'AI_CONSENT_REQUIRED', 'consent is asked first');
    await a.setDataSharingConsent(true);
    for (var i = 0; i < 5; i++) {
      await a.record();
    }
    final d = a.check();
    expect(d.code == 'DAILY_QUOTA_REACHED' && deepEquals(d.offers, ['rewarded_top_up', 'upgrade']), 'daily quota with offers');
    expect(await a.grant(const AiGrant(kind: 'rewarded_top_up', ref: 'tx1')) == 'granted', 'first top-up granted');
    expect(await a.grant(const AiGrant(kind: 'rewarded_top_up', ref: 'tx1')) == 'duplicate', 'same top-up is a duplicate');
    final b = await meter(storage);
    expect(b.check().allowed && b.check().bonusRemaining == 3, 'state survives a restart');
    b.setProducts(['ai_plus']);
    expect(b.tier.id == 'plus' && b.check().quotaRemaining == 95, 'owned product selects the tier');
    b.setConfig(ai(enabled: false));
    expect(b.check().code == 'AI_DISABLED', 'config can be replaced');
    now += day;
    final snap = b.snapshot();
    expect(snap.dayUsed == 0 && snap.bonus == 0 && snap.monthUsed == 5, 'a new day clears daily counters');
    now = t0;
  }
  // Activity before load is merged with the stored state, not lost.
  {
    final storage = MemoryFrequencyStorage();
    final a = await meter(storage);
    await a.setDataSharingConsent(true);
    await a.record(units: 2);
    await a.grant(const AiGrant(kind: 'purchase', ref: 'p1', units: 10));
    final b = AiUsageMeter(storage: storage, storageKey: 'ai', config: ai(), clock: clock);
    await b.record();
    await b.grant(const AiGrant(kind: 'purchase', ref: 'p2', units: 5));
    await b.grant(const AiGrant(kind: 'rewarded_top_up', ref: 'r1'));
    await b.load();
    final s = b.snapshot();
    expect(s.dayUsed == 3 && s.monthUsed == 3 && s.credits == 15 && s.bonus == 3 && s.topUpsToday == 1 &&
        deepEquals(s.refs, ['p1', 'p2', 'r1']) && s.dataSharingConsent == true, 'early activity is merged: ${jsonEncode(s.toJson())}');
  }
  // An early consent answer wins; early usage from an older day is dropped from daily counters.
  {
    final storage = MemoryFrequencyStorage();
    final a = await meter(storage);
    await a.setDataSharingConsent(true);
    await a.record(units: 2);
    now = t0 + day;
    final b = AiUsageMeter(storage: storage, storageKey: 'ai', config: ai(), clock: clock);
    now = t0;
    final c = AiUsageMeter(storage: storage, storageKey: 'ai', config: ai(), clock: clock);
    await c.record();
    await c.setDataSharingConsent(false);
    now = t0 + day;
    await c.load();
    final s = c.snapshot();
    expect(s.dayUsed == 0 && s.monthUsed == 3 && s.dataSharingConsent == false, 'older early usage and early consent: ${jsonEncode(s.toJson())}');
    await b.load();
    expect(b.snapshot().dayUsed == 0, 'a meter started ahead of the stored day keeps its day');
    now = t0;
  }
  // Fields a newer SDK wrote, and its version, are kept.
  {
    final storage = MemoryFrequencyStorage()..values['ai'] = jsonEncode({...consented(), 'v': 2, 'future': {'x': 1}});
    final m = await meter(storage);
    await m.record();
    final saved = jsonDecode(storage.values['ai']!) as Map<String, Object?>;
    expect(saved['v'] == 2 && deepEquals(saved['future'], {'x': 1}) && saved['dayUsed'] == 1, 'newer fields are written back');
  }
  // Corrupt or invalid state starts fresh; storage errors never throw.
  for (final raw in ['{', jsonEncode({'v': 1}), jsonEncode({...consented(), 'month': 'May'}), jsonEncode({...consented(), 'refs': [1]}),
    jsonEncode({...consented(), 'dataSharingConsent': 'yes'}), jsonEncode({...consented(), 'credits': -1}), 'null']) {
    final m = await meter(MemoryFrequencyStorage()..values['ai'] = raw);
    expect(m.snapshot().dataSharingConsent == null, 'invalid state starts fresh: $raw');
  }
  {
    final m = await meter(_FailingStorage());
    await m.setDataSharingConsent(true);
    expect((await m.record()).quotaRemaining == 4, 'failing storage keeps working in memory');
  }
  // The server copy replaces the state; malformed copies are refused.
  {
    final m = await meter(MemoryFrequencyStorage());
    expect(await m.replaceState({...consented(), 'credits': 42}), 'server copy accepted');
    expect(m.check().credits == 42, 'server copy applied');
    expect(!await m.replaceState({...consented(), 'v': 0}), 'malformed server copy refused');
  }
  // A failed grant is not persisted.
  {
    final storage = MemoryFrequencyStorage();
    final m = await meter(storage);
    final before = storage.values['ai'];
    now += 1000; // a write now would change maxSeenAt
    expect(await m.grant(const AiGrant(kind: 'purchase', ref: 'x', units: -1)) == 'invalid', 'invalid grant refused');
    expect(await m.grant(const AiGrant(kind: 'rewarded_top_up', ref: '')) == 'invalid', 'grant without a reference refused');
    expect(storage.values['ai'] == before, 'invalid grant not written');
    now = t0;
  }
  if (failed == 0) stdout.writeln('✔ AI usage meter checks pass (restarts, early activity, newer fields, corrupt data, failing storage, server copy)');
  return failed;
}

Future<void> main(List<String> args) async {
  final dir = args.isNotEmpty ? args.first : '${File.fromUri(Platform.script).parent.parent.parent.parent.path}/schemas/conformance';
  final failed = checkPolicy(dir) + await checkFrequency(dir) + await checkStorage() + await checkSession(dir) + checkUsage(dir) + await checkUsageMeter();
  if (failed > 0) {
    stderr.writeln('✖ $failed vectors or checks differ from the TypeScript reference');
    exit(1);
  }
}

// Checks the Dart ports against the TypeScript reference vectors: the policy engine against
// policy-vectors.json and the frequency controller against frequency-vectors.json.
// Usage: dart run bin/conformance.dart [path/to/schemas/conformance]
// Exit code 0 when every vector matches, 1 otherwise.
import 'dart:convert';
import 'dart:io';

import 'package:brilliance_monetization_policy/frequency.dart';
import 'package:brilliance_monetization_policy/policy.dart';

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

Future<void> main(List<String> args) async {
  final dir = args.isNotEmpty ? args.first : '${File.fromUri(Platform.script).parent.parent.parent.parent.path}/schemas/conformance';
  final failed = checkPolicy(dir) + await checkFrequency(dir) + await checkStorage();
  if (failed > 0) {
    stderr.writeln('✖ $failed vectors or checks differ from the TypeScript reference');
    exit(1);
  }
}

// Checks the Dart policy engine against the TypeScript reference vectors.
// Usage: dart run bin/conformance.dart [path/to/policy-vectors.json]
// Exit code 0 when every vector matches, 1 otherwise.
import 'dart:convert';
import 'dart:io';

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

void main(List<String> args) {
  final path = args.isNotEmpty
      ? args.first
      : '${File.fromUri(Platform.script).parent.parent.parent.parent.path}/schemas/conformance/policy-vectors.json';
  final doc = jsonDecode(File(path).readAsStringSync()) as Map<String, Object?>;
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
  if (failed > 0) {
    stderr.writeln('✖ $failed of ${vectors.length} policy vectors differ from the TypeScript reference');
    exit(1);
  }
  stdout.writeln('✔ ${vectors.length} policy vectors match the TypeScript reference (format version ${doc['version']})');
}
